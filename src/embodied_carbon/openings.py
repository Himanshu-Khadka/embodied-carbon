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


def opening_takeoff(pdf_path):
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
