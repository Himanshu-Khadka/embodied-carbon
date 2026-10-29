# Sheet index from the title block (bottom-right of every sheet).
# Checked 2026-10-27 on all 7 *_Drawings*.pdf files: every page except the
# cover has sheet_no and title. Scale is blank only on M000, M300, M400 and
# M500, where the drawings leave the SCALE: field empty.

import sys
from functools import cache

import pymupdf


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

    doc.close()
    return records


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
        for block in page.get_text("dict")["blocks"]:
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
    for names in FLOORS:
        for floor in names:
            view = f"{floor} FLOOR PLAN"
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
