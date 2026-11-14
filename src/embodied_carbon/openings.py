"""Windows and exterior doors (Phase 2, step 4).

Sizes come from the door and window schedules (OPENINGS SCHEDULE sheet);
counts come from the tags on every floor plan.
"""

import re
import sys
from collections import Counter

import pymupdf

from embodied_carbon.intake import find_sheet, floor_plans

TAG = re.compile(r"^[WD][A-Z]\d{2}$")  # WA01, DB01...


def text_lines(page):
    """Words grouped into lines: {rounded y: [words left to right]}."""
    lines = {}
    turn = page.rotation_matrix  # rotated sheets store words sideways
    for w in page.get_text("words"):
        w = (*(pymupdf.Rect(w[:4]) * turn), *w[4:])
        lines.setdefault(round(w[1]), []).append(w)
    return [sorted(ws, key=lambda w: w[0]) for _, ws in sorted(lines.items())]


def read_schedules(page):
    """{tag: {"type": "WINDOW TYPE A", "width_mm", "height_mm"}} from the
    schedule rows: TAG, TYPE, metric width, metric height, ..."""
    schedule = {}
    for words in text_lines(page):
        texts = [w[4] for w in words]
        # Other text (notes, drawings) can share the line; the row starts
        # at the tag.
        starts = [i for i, t in enumerate(texts) if TAG.match(t)]
        if not starts:
            continue
        texts = texts[starts[0] :]
        numbers = [int(t) for t in texts if t.isdigit() and int(t) >= 300]
        if len(numbers) < 2:
            continue
        type_name = " ".join(texts[1:4])  # e.g. DOOR TYPE A
        schedule[texts[0]] = {
            "type": type_name,
            "width_mm": numbers[0],
            "height_mm": numbers[1],
        }
    return schedule


def exterior_door_types(page):
    """Door types whose legend says EXTERIOR, e.g. {"DOOR TYPE A"}."""
    types = set()
    for block in page.get_text("blocks"):
        text = " ".join(block[4].split())
        match = re.match(r"(DOOR TYPE [A-Z]) (.*)", text)
        if match and "EXTERIOR" in match.group(2):
            types.add(match.group(1))
    return types


def legends(page):
    """What the schedule sheet says about each type and the glazing:
    ({"WINDOW TYPE A": "FIXED", ...}, {"DOOR TYPE A": "EXTERIOR ..."}, "TRIPLE")."""
    text = " ".join(page.get_text().split())
    windows = {
        f"WINDOW TYPE {t}": style
        for t, style in re.findall(r"WINDOW TYPE ([A-Z]) ([A-Z-]+)", text)
    }
    doors = {}  # first mention is the legend; later ones are schedule rows
    for t, desc in re.findall(
        r"DOOR TYPE ([A-Z]) ([A-Z][A-Z ,/-]*?)(?= DOOR | WINDOW |$)", text
    ):
        doors.setdefault(f"DOOR TYPE {t}", desc.strip())
    glazing = re.search(r"GLAZING SHOWN AS (\w+)", text)
    return windows, doors, glazing.group(1) if glazing else None


SIZE = re.compile(
    r"(\d{1,2})'\s*-?\s*(\d{1,2})?\"?\s*X\s*(\d{1,2})'\s*-?\s*(\d{1,2})?\"?"
)
INCH_SIZE = re.compile(r"^(\d{2})\s*X\s*(\d{2})$")  # 24x48 (inches), Toronto
WINDOW_STYLES = ("FIXED", "CASEMENT", "AWNING", "SLIDING", "SLIDER", "SINGLE HUNG",
                 "DOUBLE HUNG", "HUNG")


def display_words(page):
    """(rect as displayed, rect as stored, text) for each word."""
    turn = page.rotation_matrix
    return [(pymupdf.Rect(w[:4]) * turn, pymupdf.Rect(w[:4]), w[4])
            for w in page.get_text("words")]


def table_rows(page, title):
    """Rows of a schedule table titled e.g. "WINDOW SCHEDULE" on a plan
    sheet: [(mark, row text)], read below its MARK header, within the
    table's columns (another table can sit beside it)."""
    words = display_words(page)
    heads = [w for w in words if w[2].upper() == "MARK"]
    titles = [
        w for w in words if w[2].upper() == title.split()[0]
        and any(x[2].upper() == title.split()[1] and abs(x[0].y0 - w[0].y0) < 3
                and 0 < x[0].x0 - w[0].x1 < 15 for x in words)
    ]
    rows = []
    for t in titles:
        below = [h for h in heads if 0 < h[0].y0 - t[0].y1 < 40]
        if not below:
            continue
        mark = min(below, key=lambda h: abs(h[0].x0 - t[0].x0))[0]
        right = [h[0].x0 for h in heads if h[0].x0 > mark.x1 + 50 and abs(h[0].y0 - mark.y0) < 3]
        x0, x1 = mark.x0 - 15, min(right, default=page.rect.width) - 10
        cells = sorted((w for w in words if x0 <= w[0].x0 < x1 and mark.y1 < w[0].y0 < mark.y1 + 200),
                       key=lambda w: (w[0].y0, w[0].x0))
        lines = []
        for w in cells:
            if lines and abs(w[0].y0 - lines[-1][0][0].y0) < 4:
                lines[-1].append(w)
            else:
                lines.append([w])
        for line in lines:
            line.sort(key=lambda w: w[0].x0)
            first = line[0]
            if first[0].x0 < mark.x1 + 5 and len(first[2]) <= 2 and first[2].isalnum():
                rows.append((first[2], " ".join(w[2] for w in line[1:]).upper(), first[1]))
    return rows


def has_bubble(shapes, rect):
    """A tag drawn inside a circle or hexagon: one small shape round it, or
    small pieces close by on all four corners (a hexagon is often drawn as
    separate lines). Plain words in the notes have neither."""
    size = max(rect.width, rect.height)
    centre = (rect.tl + rect.br) / 2
    corners = set()
    for d in shapes:
        if d.width > 4 * size or d.height > 4 * size:
            continue
        if d.contains(rect) and not rect.contains(d):
            return True
        reach = 1.2 * size
        if not d.intersects(pymupdf.Rect(centre.x - reach, centre.y - reach,
                                         centre.x + reach, centre.y + reach)):
            continue
        sides_x = {s for s, hit in ((False, d.x0 < centre.x - 0.2 * size),
                                    (True, d.x1 > centre.x + 0.2 * size)) if hit}
        sides_y = {s for s, hit in ((False, d.y0 < centre.y - 0.2 * size),
                                    (True, d.y1 > centre.y + 0.2 * size)) if hit}
        corners |= {(x, y) for x in sides_x for y in sides_y}
    return len(corners) == 4


def plan_schedule_openings(pdf_path):
    """Windows from a WINDOW SCHEDULE table printed on the floor plan sheet
    (US and small-builder sets): mark, size like 3'-0" x 4'-0", style.
    Counted by the marks in bubbles on the plan."""
    doc = pymupdf.open(pdf_path)
    lines, styles, where = [], {}, []
    for storey, (index, _, view) in enumerate(floor_plans(pdf_path)):
        page = doc[index]
        rows = table_rows(page, "WINDOW SCHEDULE")
        if not rows:
            continue
        shapes = [d["rect"] for d in page.get_drawings() if d["rect"].width < 100]
        in_table = [stored for _, _, stored in rows]
        for mark, text, _ in rows:
            size = SIZE.search(text)
            if not size:
                continue
            w_ft, w_in, h_ft, h_in = (int(v or 0) for v in size.groups())
            width, height = (w_ft * 12 + w_in) * 25.4, (h_ft * 12 + h_in) * 25.4
            style = next((st for st in WINDOW_STYLES if st in text[size.end():]), "")
            style = {"SLIDER": "SLIDING", "SINGLE HUNG": "SLIDING", "DOUBLE HUNG": "SLIDING",
                     "HUNG": "SLIDING"}.get(style, style)
            count = sum(
                1 for _, stored, t in display_words(page)
                if t == mark and stored not in in_table and has_bubble(shapes, stored)
            )
            if not count:
                continue
            kind = f"WINDOW {mark}"
            styles[kind] = style
            lines.append({
                "storey": storey, "floor": view.split()[0], "tag": mark, "type": kind,
                "kind": "window", "width_mm": round(width), "height_mm": round(height),
                "count": count, "area_m2": width * height / 1e6 * count,
            })
        where.append(f"page {index + 1} ({view}, window schedule)")
    doc.close()
    return lines, styles, where


def drawn_label_openings(pdf_path):
    """Windows labelled on the plan as drawn notes like "24x48 / WINDOW"
    (sizes in inches; Toronto). Read by OCR; style not given."""
    from embodied_carbon import ocr

    lines, styles, where = [], {}, []
    for storey, (index, _, view) in enumerate(floor_plans(pdf_path)):
        found = ocr.page_lines(pdf_path, index)
        sizes = Counter()
        for text, rect in found:
            m = INCH_SIZE.match(text.replace(" ", ""))
            if not m:
                continue
            size = min(rect.width, rect.height)  # text height, sideways too
            near = [t for t, r in found
                    if "WINDOW" in t and abs(r.x0 - rect.x0) < 3 * size
                    and abs(r.y0 - rect.y0) < 3 * size]
            if near:
                sizes[(int(m.group(1)), int(m.group(2)))] += 1
        for (w, h), count in sorted(sizes.items()):
            kind = f"WINDOW {w}x{h} (style not named: casement assumed)"
            styles[kind] = "CASEMENT"
            lines.append({
                "storey": storey, "floor": view.split()[0], "tag": f"{w}x{h}", "type": kind,
                "kind": "window", "width_mm": round(w * 25.4), "height_mm": round(h * 25.4),
                "count": count, "area_m2": w * h * 25.4 ** 2 / 1e6 * count,
            })
        if sizes:
            where.append(f"page {index + 1} ({view}, window labels read by OCR)")
    return lines, styles, where


def generic_openings(pdf_path):
    """Windows for sets without an OPENINGS SCHEDULE sheet. Exterior doors
    aren't told apart from interior ones here, so none are counted."""
    lines, styles, where = plan_schedule_openings(pdf_path)
    if not lines:
        lines, styles, where = drawn_label_openings(pdf_path)
    if not lines:
        raise ValueError("no openings schedule sheet, schedule table or window labels")
    return {
        "plan": "; ".join(where) + "; exterior doors not counted (not identified)",
        "lines": lines,
        "window_styles": styles,
        "door_types": {},
        "glazing": None,
    }


def opening_takeoff(pdf_path):
    try:
        find_sheet(pdf_path, "OPENINGS SCHEDULE")
    except ValueError:
        return generic_openings(pdf_path)
    doc = pymupdf.open(pdf_path)
    schedule_index, _ = find_sheet(pdf_path, "OPENINGS SCHEDULE")
    schedule_page = doc[schedule_index]
    schedule = read_schedules(schedule_page)
    exterior = exterior_door_types(schedule_page)
    windows, doors, glazing = legends(schedule_page)
    exterior |= {t for t, desc in doors.items() if desc.startswith("EXTERIOR")}

    lines = []
    plans = floor_plans(pdf_path)
    for storey, (plan_index, _, view) in enumerate(plans):
        counts = Counter(
            w[4] for w in doc[plan_index].get_text("words") if w[4] in schedule
        )
        for tag, count in sorted(counts.items()):
            item = schedule[tag]
            is_window = tag.startswith("W")
            if not is_window and item["type"] not in exterior:
                continue  # interior doors do not cut the exterior wall
            area = item["width_mm"] * item["height_mm"] / 1e6
            lines.append(
                {
                    "storey": storey,
                    "floor": view.split()[0],
                    "tag": tag,
                    "type": item["type"],
                    "kind": "window" if is_window else "exterior door",
                    "width_mm": item["width_mm"],
                    "height_mm": item["height_mm"],
                    "count": count,
                    "area_m2": area * count,
                }
            )
    doc.close()
    sheets = ", ".join(f"page {i + 1} ({view})" for i, _, view in plans)
    return {
        "plan": sheets,
        "lines": lines,
        "window_styles": windows,
        "door_types": doors,
        "glazing": glazing,
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.openings <drawings.pdf>")

    result = opening_takeoff(sys.argv[1])
    print(f"Counted on {result['plan']}")
    print(
        f"{'floor':<8}{'tag':<6}{'kind':<15}{'size mm':>12}{'count':>7}{'area m2':>10}"
    )
    total = 0.0
    for line in result["lines"]:
        total += line["area_m2"]
        size = f"{line['width_mm']}x{line['height_mm']}"
        print(
            f"{line['floor']:<8}{line['tag']:<6}{line['kind']:<15}{size:>12}"
            f"{line['count']:>7}{line['area_m2']:>10.2f}"
        )
    print(f"{'Total':<48}{total:>10.2f}")
