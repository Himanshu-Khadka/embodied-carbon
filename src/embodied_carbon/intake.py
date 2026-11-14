# Sheet index from the title block (bottom-right of every sheet).
# Checked 2026-10-27 on all 7 *_Drawings*.pdf files: every page except the
# cover has sheet_no and title. Scale is blank only on M000, M300, M400 and
# M500, where the drawings leave the SCALE: field empty.

import re
import sys
from functools import cache

import pymupdf

from embodied_carbon.fonts import TEXT_ONLY


def title_block_words(page):
    """Return (rect, text) for each word in the bottom-right title block."""
    words = []
    for word in page.get_text("words"):
        # Word coords are in the unrotated page; rotation_matrix maps them
        # into the page as displayed, so this works on rotated sheets too.
        rect = pymupdf.Rect(word[:4]) * page.rotation_matrix
        if rect.x0 > 0.80 * page.rect.width and rect.y0 > 0.75 * page.rect.height:
            words.append((rect, word[4]))
    words.sort(key=lambda w: (round(w[0].y0), w[0].x0))
    return words


def find_label(words, label):
    """Return the rect covering a label such as "SHEET NO:", or None."""
    parts = label.split()
    for i in range(len(words) - len(parts) + 1):
        candidate = words[i : i + len(parts)]
        if [text for _, text in candidate] == parts:
            rect = pymupdf.Rect(candidate[0][0])
            for word_rect, _ in candidate[1:]:
                rect |= word_rect
            return rect
    return None


def join(words):
    return " ".join(text for _, text in words)


def value_right_of(words, label_rect):
    """Words to the right of a label on the same line (within 10 pt)."""
    label_mid = (label_rect.y0 + label_rect.y1) / 2
    return join(
        (rect, text)
        for rect, text in words
        if rect.x0 > label_rect.x1 and abs((rect.y0 + rect.y1) / 2 - label_mid) < 10
    )


@cache  # every step looks sheets up by title; read the title blocks once
def index_sheets(pdf_path):
    """Return the title-block metadata for each page in a PDF."""
    records = []
    doc = pymupdf.open(pdf_path)

    for page_number, page in enumerate(doc, start=1):
        record = {"page": page_number, "sheet_no": "", "title": "", "scale": ""}
        records.append(record)

        words = title_block_words(page)
        title_label = find_label(words, "SHEET TITLE:")
        project_label = find_label(words, "PROJECT NO:")
        scale_label = find_label(words, "SCALE:")
        sheet_label = find_label(words, "SHEET NO:")
        if title_label is None:
            continue  # cover page, no title block

        # Drop stray drawing text that pokes into the block from the left.
        words = [w for w in words if w[0].x0 > title_label.x0 - 10]

        if scale_label:
            record["scale"] = value_right_of(words, scale_label)

        if sheet_label:
            # The sheet number is printed large, just below its label.
            record["sheet_no"] = join(w for w in words if w[0].y1 > sheet_label.y1 + 1)

        if project_label:
            # Title words sit between SHEET TITLE: and PROJECT NO:. The
            # project name sits there too, but in smaller text, so keep
            # only words close to the tallest one.
            between = [
                w
                for w in words
                if w[0].y0 > title_label.y1 - 2 and w[0].y1 < project_label.y0
            ]
            if between:
                tallest = max(w[0].height for w in between)
                record["title"] = join(
                    w for w in between if w[0].height > 0.8 * tallest
                )

    if not any(r["title"] for r in records):
        # No CMHC-style labels anywhere: read the title blocks generically.
        records = generic_index(doc)
    doc.close()
    return records


SHEET_NO = re.compile(r"^[A-Z]{0,3}[-.]?\d{1,3}(\.\d{1,2})?([-.][A-Z0-9]{1,2})?$")
SCALE_TEXT = re.compile(r"(\d+(/\d+)?\"?\s*=\s*1'|1\s*:\s*\d+|NTS|N\.T\.S)", re.IGNORECASE)
LABELS = ("SHEET", "TITLE", "SCALE", "DATE", "DRAWING", "DRAWN", "CHECKED", "PROJECT",
          "REVISION", "NO.", "ISSUE")


def zone_lines(page):
    """(size, text, rect) for each text line in the title-block strips: the
    right 22% and the bottom 20% of the sheet as displayed (rotated text and
    rotated pages included)."""
    width, height = page.rect.width, page.rect.height
    out = []
    for block in page.get_text("dict", flags=TEXT_ONLY)["blocks"]:
        for line in block.get("lines", []):
            text = " ".join(s["text"] for s in line["spans"]).strip()
            if not text:
                continue
            rect = pymupdf.Rect(line["bbox"]) * page.rotation_matrix
            if rect.x0 > 0.78 * width or rect.y0 > 0.80 * height:
                size = max(s["size"] for s in line["spans"])
                out.append((size, " ".join(text.upper().split()), rect))
    return out


def generic_index(doc):
    """Sheet number, title and scale for title blocks without CMHC's
    "SHEET TITLE:" / "SHEET NO:" labels (e.g. Toronto and Portland sets).

    Sheet number: the biggest short code like A2, 03-A or S-101.
    Title: the biggest other line that isn't repeated on most sheets
    (the project name and the office address are)."""
    pages = [zone_lines(page) for page in doc]
    counts = {}
    for lines in pages:
        for text in {t for _, t, _ in lines}:
            counts[text] = counts.get(text, 0) + 1
    repeated = {t for t, n in counts.items() if len(pages) > 2 and n > len(pages) / 2}

    records = []
    for number, lines in enumerate(pages, start=1):
        record = {"page": number, "sheet_no": "", "title": "", "scale": ""}
        records.append(record)
        codes = [(s, t) for s, t, _ in lines if SHEET_NO.match(t)]
        if codes:
            record["sheet_no"] = max(codes)[1]
        titles = [
            (s, t)
            for s, t, _ in lines
            if t not in repeated
            and not SHEET_NO.match(t)
            and sum(c.isalpha() for c in t) >= 4
            and not t.startswith(LABELS)
        ]
        if titles and record["sheet_no"]:
            record["title"] = joined_title(lines, max(titles))
        scales = [t for _, t, _ in lines if SCALE_TEXT.search(t)]
        if scales:
            record["scale"] = SCALE_TEXT.search(scales[0]).group(0)
    return records


def joined_title(lines, top):
    """A title set over two lines ("FOUNDATION, FLOOR" / "AND ROOF PLANS"):
    the biggest line plus the lines right after it in the same type size."""
    size, text = top
    parts, last = [], None
    for s, t, rect in lines:
        if abs(s - size) > 0.3:
            continue
        gap = max(rect.x0 - last.x1, last.x0 - rect.x1, rect.y0 - last.y1,
                  last.y0 - rect.y1) if parts else 0
        if gap > 2 * size:
            break
        if t == text or parts:
            parts.append(t)
            last = rect
    return " ".join(parts) or text


def plan_views(title):
    """View names on a sheet that holds several: "FOUNDATION, FLOOR AND ROOF
    PLANS" -> ["FOUNDATION PLAN", "FLOOR PLAN", "ROOF PLAN"]. [] otherwise."""
    match = re.fullmatch(r"(.+?)\s+PLANS", title)
    if not match:
        return []
    names = [n.strip() for n in re.split(r",|&|\bAND\b", match.group(1))]
    names = [n for n in names if n]
    return [f"{n} PLAN" for n in names] if len(names) > 1 else []


# Other names offices give the same sheet (CMHC name first).
SHEET_SYNONYMS = {
    "OPENINGS SCHEDULE": (
        "DOOR & WINDOW SCHEDULE",
        "WINDOW & DOOR SCHEDULE",
        "DOOR AND WINDOW SCHEDULE",
        "WINDOW AND DOOR SCHEDULE",
        "WINDOW SCHEDULE",
    ),
    "TYPICAL NOTES": ("GENERAL NOTES",),
    "ASSEMBLIES SCHEDULE": ("ASSEMBLY SCHEDULE", "ASSEMBLIES"),
}


def find_sheet(pdf_path, title_start, discipline="A"):
    """0-based page index and title of the first sheet of a discipline
    (A = architectural, S = structural) whose title starts with title_start.

    Sets without a CMHC-style title block: the page where the words appear
    in the biggest type (a view title is printed larger than notes)."""
    for name in (title_start, *SHEET_SYNONYMS.get(title_start, ())):
        for sheet in index_sheets(pdf_path):
            title = sheet["title"]
            # other names may follow a project prefix ("ON Sixplex GENERAL NOTES")
            hit = title.startswith(name) or (name != title_start and name in title)
            if sheet["sheet_no"].startswith(discipline) and hit:
                return sheet["page"] - 1, title
    # Small sets often put everything on A sheets or number sheets 01, 02...
    # with no discipline letter: take the title from any sheet.
    for name in (title_start, *SHEET_SYNONYMS.get(title_start, ())):
        for sheet in index_sheets(pdf_path):
            if sheet["title"].startswith(name):
                return sheet["page"] - 1, sheet["title"]
    # One sheet with several plans ("FOUNDATION, FLOOR AND ROOF PLANS").
    for sheet in index_sheets(pdf_path):
        if any(v.startswith(title_start) for v in plan_views(sheet["title"])):
            return sheet["page"] - 1, sheet["title"]
    found = page_with_heading(pdf_path, title_start)
    if found is not None:
        return found, title_start
    raise ValueError(f"no {discipline} sheet titled {title_start!r}")


@cache
def page_with_heading(pdf_path, words):
    """Page index where `words` start a line in the largest type, or None."""
    best = None
    doc = pymupdf.open(pdf_path)
    for index, page in enumerate(doc):
        for block in page.get_text("dict", flags=TEXT_ONLY)["blocks"]:
            for line in block.get("lines", []):
                text = " ".join(span["text"] for span in line["spans"]).strip().upper()
                if text.startswith(words):
                    size = max(span["size"] for span in line["spans"])
                    if best is None or size > best[0]:
                        best = (size, index)
    doc.close()
    return best[1] if best else None


# Names each storey's plan goes by, bottom up (first match per storey wins).
FLOORS = (
    ("MAIN", "GROUND", "FIRST"),
    ("SECOND", "UPPER"),
    ("THIRD",),
    ("FOURTH",),
)


def floor_plans(pdf_path):
    """[(page index, sheet title, view title)] for each storey, bottom up.

    Only the first sheet per floor is used: a second MAIN FLOOR PLAN sheet
    (e.g. "- ENHANCED ACCESSIBILITY") is another layout of the same floor.
    """
    plans = []
    for storey, names in enumerate(FLOORS):
        views = [f"{floor} FLOOR PLAN" for floor in names]
        if storey == 0:
            # Smaller sets title the bottom storey just "FLOOR PLAN".
            views.append("FLOOR PLAN")
        for view in views:
            try:
                index, title = find_sheet(pdf_path, view)
            except ValueError:
                continue
            if index not in [p[0] for p in plans]:
                plans.append((index, title, view))
                break
        else:
            break
    return plans


def view_regions(page):
    """Areas of the sheet holding one drawing each, in reading order
    (top row first, left to right). A view is a group of drawn lines
    that touch (within 1 pt); the biggest groups are the views, small ones
    are keys and stray marks. The title block strips are left out."""
    from shapely.geometry import box
    from shapely.ops import unary_union

    width, height = page.rect.width, page.rect.height
    shapes = []
    for drawing in page.get_drawings():
        r = drawing["rect"]
        if r.width > 0.5 * width or r.height > 0.5 * height:
            continue  # sheet border
        if r.x0 > 0.78 * width or (r.y0 > 0.80 * height and r.x0 > 0.5 * width):
            continue  # title block
        shapes.append(box(r.x0, r.y0, r.x1 + 0.01, r.y1 + 0.01).buffer(1))
    if not shapes:
        return []
    groups = unary_union(shapes)
    groups = [pymupdf.Rect(g.bounds) for g in getattr(groups, "geoms", [groups])]
    biggest = max(r.get_area() for r in groups)
    views = [r for r in groups if r.get_area() >= 0.15 * biggest]
    rows = []
    for r in sorted(views, key=lambda r: r.y0):
        centre = (r.y0 + r.y1) / 2
        if rows and centre < max(v.y1 for v in rows[-1]):
            rows[-1].append(r)
        else:
            rows.append([r])
    return [r for row in rows for r in sorted(row, key=lambda r: r.x0)]


def view_page(doc, index, view, title):
    """The page to measure one view on. Usually the sheet itself; when the
    sheet holds several plans (its title names them), a copy of the sheet
    with everything outside that view removed. The views are matched to the
    title's names in reading order, the biggest drawings first (smaller
    ones are details). Returns (page, note)."""
    page = doc[index]
    views = plan_views(title)
    names = [v for v in views if v.startswith(view) or view.startswith(v)]
    if not names:
        return page, ""
    regions = view_regions(page)
    if len(regions) < len(views):
        return page, ""
    keep = sorted(regions, key=lambda r: -r.get_area())[: len(views)]
    regions = [r for r in regions if r in keep]
    region = regions[views.index(names[0])]
    copy = pymupdf.open()
    copy.insert_pdf(doc, from_page=index, to_page=index)
    # keep the "rebuilt from a scan" mark (scans.py) on the copy
    copy.set_metadata({"keywords": (doc.metadata or {}).get("keywords", "")})
    part = copy[0]
    full = part.rect
    for strip in (
        pymupdf.Rect(full.x0, full.y0, region.x0, full.y1),
        pymupdf.Rect(region.x1, full.y0, full.x1, full.y1),
        pymupdf.Rect(full.x0, full.y0, full.x1, region.y0),
        pymupdf.Rect(full.x0, region.y1, full.x1, full.y1),
    ):
        if not strip.is_empty:
            part.add_redact_annot(strip)
    part.apply_redactions(
        images=pymupdf.PDF_REDACT_IMAGE_NONE,
        graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED,
        text=pymupdf.PDF_REDACT_TEXT_REMOVE,
    )
    number = views.index(names[0]) + 1
    note = f"view {number} of {len(views)} on the sheet (reading order)"
    return part, note


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.intake <drawings.pdf>")

    sheets = index_sheets(sys.argv[1])
    print(f"{'page':>4}  {'sheet_no':<12}  {'title':<40}  scale")
    for sheet in sheets:
        print(
            f"{sheet['page']:>4}  {sheet['sheet_no']:<12}  "
            f"{sheet['title']:<40}  {sheet['scale']}"
        )
