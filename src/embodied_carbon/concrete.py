"""Concrete takeoff from the structural foundation plan (Phase 1).

Measures the grade beam and slab on the foundation plan from vector
geometry, reads their depths from the plan notes, and returns volumes.
"""

import re
import sys
from functools import cache
from pathlib import Path

import pymupdf
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from embodied_carbon import region
from embodied_carbon.intake import index_sheets

PT_TO_MM = 25.4 / 72  # one PDF point on paper, in mm
GREY = 0.75  # fill colour the drawings use for concrete in plan
FACTORS_CSV = Path(__file__).resolve().parents[2] / "data/factors/concrete.csv"


def find_foundation_plan(pdf_path):
    """Return the 0-based page index of the structural foundation plan."""
    for sheet in index_sheets(pdf_path):
        if sheet["sheet_no"].startswith("S") and sheet["title"] == "FOUNDATION PLAN":
            return sheet["page"] - 1
    for sheet in index_sheets(pdf_path):  # sets without S sheets
        if sheet["title"].startswith("FOUNDATION"):
            return sheet["page"] - 1
    raise ValueError("no structural FOUNDATION PLAN sheet found")


def scale_in(text):
    """'1 : 50' -> 50; imperial '1/4" = 1'-0"' -> 48; else None."""
    match = re.search(r"\b1\s*:\s*(\d+)", text)
    if match:
        return int(match.group(1))
    match = re.search(
        r"(\d+)\s*/\s*(\d+)\s*(?:\"|''|IN)\s*=\s*1\s*(?:'|FT)\s*-?\s*0?",
        text.upper().replace("\u2019", "'").replace("\u201d", '"'),
    )
    if match:
        return round(12 * int(match.group(2)) / int(match.group(1)))
    return None


def view_scale(page, view_title):
    """Read the '1 : 50' printed next to a view title, return 50."""
    for block in page.get_text("blocks"):
        text = block[4]
        if view_title in text.upper() and scale_in(text):
            return scale_in(text)
    # Otherwise take the nearest scale just below the title.
    for title in page.search_for(view_title):
        below = pymupdf.Rect(title.x0 - 40, title.y0, title.x1 + 40, title.y1 + 30)
        if scale_in(page.get_textbox(below)):
            return scale_in(page.get_textbox(below))
    # Last: a single scale used on the whole sheet (title block).
    scales = {scale_in(b[4]) for b in page.get_text("blocks")} - {None}
    if len(scales) == 1:
        return scales.pop()
    # No scale printed as text (often drawn as lines, or left out): work it
    # out from the dimension strings and the lines they label.
    found = scale_from_dimensions(page)
    if found:
        return found
    raise ValueError(f"no scale found next to {view_title!r}")


# Scales used on house drawings: imperial (1/4" = 1'-0" is 48) and metric.
COMMON_SCALES = (24, 32, 48, 50, 64, 75, 96, 100, 125, 150, 192, 200)
FEET_INCHES = re.compile(r"^(\d{1,3})'(?:\s*-?\s*(\d{1,2})(?:\s+(\d)/(\d))?\")?$")


def dimension_values_mm(page):
    """Lengths written on the sheet: 36' / 14'-10" / [10973], in mm, with
    the word's rectangle. Only 1 m and over, so door widths don't swamp it."""
    values = []
    for word in page.get_text("words"):
        text = word[4].strip()
        match = FEET_INCHES.match(text)
        if match:
            feet, inches = int(match.group(1)), int(match.group(2) or 0)
            value = (feet * 12 + inches) * 25.4
        elif re.fullmatch(r"\[\d{4,5}\]", text):
            value = float(text[1:-1])
        else:
            continue
        if value >= 1000:
            values.append((value, pymupdf.Rect(word[:4])))
    return values


def dimension_span(rect, segments):
    """Length in points of the dimension line a number labels: the run of
    collinear horizontal (or vertical, for turned text) segments next to the
    number, joined across the gap left for the text. None if not found."""
    vertical = rect.height > 1.5 * rect.width
    centre = (rect.tl + rect.br) / 2
    across, along = (centre.x, centre.y) if vertical else (centre.y, centre.x)
    size = min(rect.width, rect.height)
    runs = []
    for (a, b) in segments:
        if (abs(a.x - b.x) < 0.5) != vertical:
            continue
        level = a.x if vertical else a.y
        if abs(level - across) > 2.5 * size:
            continue
        lo, hi = sorted((a.y, b.y) if vertical else (a.x, b.x))
        runs.append((round(level, 1), lo, hi))
    best = None
    for level in {r[0] for r in runs}:
        parts = sorted((lo, hi) for lv, lo, hi in runs if abs(lv - level) < 0.6)
        merged = []
        for lo, hi in parts:
            gap = max(rect.width, rect.height) + 3 * size
            if merged and lo - merged[-1][1] <= gap:
                merged[-1][1] = max(merged[-1][1], hi)
            else:
                merged.append([lo, hi])
        for lo, hi in merged:
            covers = lo - size <= along <= hi + size and hi - lo > 4 * size
            if covers and (best is None or abs(level - across) < best[0]):
                best = (abs(level - across), hi - lo)
    return best[1] if best else None


@cache
def dimension_votes(pdf_path, index):
    """{scale: how many written dimensions (36', [10973]) agree on it} for one
    sheet. Each number is paired with the dimension line it sits on; written
    mm / drawn length gives a scale, snapped to a common one within 2%."""
    page = pymupdf.open(pdf_path)[index]
    segments = [
        (item[1], item[2])
        for drawing in page.get_drawings()
        for item in drawing["items"]
        if item[0] == "l"
        and (abs(item[1].x - item[2].x) < 0.5 or abs(item[1].y - item[2].y) < 0.5)
    ]
    votes = {}
    for value, rect in dimension_values_mm(page):
        length = dimension_span(rect, segments)
        if not length:
            continue
        scale = value / length / PT_TO_MM
        near = min(COMMON_SCALES, key=lambda c: abs(c - scale))
        if abs(near - scale) <= 0.02 * near:
            votes[near] = votes.get(near, 0) + 1
    return votes


def clear_winner(votes):
    ranked = sorted(votes.items(), key=lambda kv: -kv[1]) + [(None, 0), (None, 0)]
    (best, top), (_, second) = ranked[0], ranked[1]
    if best and top >= 3 and top > second:
        return best
    return None


def scale_from_dimensions(page):
    """Scale read from the dimension strings, or None.

    From this sheet when one common scale clearly wins; otherwise the clear
    winner over all the set's sheets, if this sheet has a match at it or no
    readable dimensions at all (a set's plans are usually drawn at one scale)."""
    path = page.parent.name
    votes = dimension_votes(path, page.number)
    if clear_winner(votes):
        return clear_winner(votes)
    total = {}
    for index in range(len(page.parent)):
        for scale, hits in dimension_votes(path, index).items():
            total[scale] = total.get(scale, 0) + hits
    best = clear_winner(total)
    if best and (votes.get(best) or not votes):
        return best
    return drawn_ratio(path, page.number)


@cache
def drawn_ratio(pdf_path, index):
    """Scale of a sheet not drawn to a standard scale (NOT TO SCALE plots
    fitted to the paper): written length / drawn length of the biggest
    dimensions, when two of the three biggest agree within 2%. Not snapped
    to a common scale; walls.calibrate checks it against the building."""
    page = pymupdf.open(pdf_path)[index]
    segments = [
        (item[1], item[2])
        for drawing in page.get_drawings()
        for item in drawing["items"]
        if item[0] == "l"
        and (abs(item[1].x - item[2].x) < 0.5 or abs(item[1].y - item[2].y) < 0.5)
    ]
    ratios = []
    for value, rect in sorted(dimension_values_mm(page), key=lambda v: -v[0]):
        length = dimension_span(rect, segments)
        if length:
            ratios.append(value / length / PT_TO_MM)
        if len(ratios) == 3:
            break
    for a, b in [(0, 1), (0, 2), (1, 2)]:
        if b < len(ratios) and abs(ratios[a] - ratios[b]) <= 0.02 * ratios[a]:
            return round((ratios[a] + ratios[b]) / 2, 2)
    return None


def concrete_outline(page):
    """Union of the grey-filled shapes, i.e. the grade beam in plan."""
    shapes = [
        box(*drawing["rect"])
        for drawing in page.get_drawings()
        if drawing["type"] == "f"
        and drawing["fill"]
        and all(abs(c - GREY) < 0.01 for c in drawing["fill"])
    ]
    return unary_union(shapes)


def slab_outline(beam):
    """Slab = everything inside the outer grade beam ring, minus any interior
    grade beams (multi-unit buildings have one slab bay per unit)."""
    parts = list(getattr(beam, "geoms", [beam]))
    main = max(parts, key=lambda g: g.area)
    bays = unary_union([Polygon(ring) for ring in main.interiors])
    return bays.difference(unary_union([g for g in parts if g is not main]))


def check_scale(page, outline, mm_per_pt):
    """Compare the measured outline against the overall dimension strings.

    Returns (dimension_mm, measured_mm, error_%) for the width and height.
    """
    numbers = [
        int(word[4])
        for word in page.get_text("words")
        if word[4].isdigit() and len(word[4]) >= 4
    ]
    x0, y0, x1, y1 = outline.bounds
    checks = []
    for measured in ((x1 - x0) * mm_per_pt, (y1 - y0) * mm_per_pt):
        dimension = min(numbers, key=lambda n: abs(n - measured))
        checks.append((dimension, measured, 100 * (measured - dimension) / dimension))
    return checks


def note_value(page, pattern):
    """First number matched by a regex in the page text, as a float."""
    text = " ".join(page.get_text().split())  # notes wrap across lines
    match = re.search(pattern, text, re.IGNORECASE)
    if not match:
        raise ValueError(f"note not found: {pattern}")
    return float(match.group(1))


def mix_spec(doc, use):
    """Read one row of the CONCRETE STRENGTH AND MIX SPECIFICATIONS table.

    Returns {"exposure": "S-2", "strength_mpa": 32, "air": "yes"} for the
    row whose USE column starts with `use` (e.g. "GRADE BEAMS").
    """
    for page in doc:
        if "CONCRETE STRENGTH AND MIX SPECIFICATIONS" not in page.get_text():
            continue
        hits = page.search_for(use)
        if not hits:
            continue
        row = hits[0]
        # Every word whose vertical middle falls inside this table row.
        words = [
            w
            for w in page.get_text("words")
            if row.y0 - 4 < (w[1] + w[3]) / 2 < row.y1 + 16
        ]
        words.sort(key=lambda w: (round(w[1]), w[0]))
        left = [w[4] for w in words if w[0] < row.x0]
        text = " ".join(w[4] for w in words)
        strength = re.search(r"(\d+)\s*MPa", text)
        return {
            "exposure": left[-1] if left else "",
            "strength_mpa": int(strength.group(1)),
            "air": "no" if "NONE" in text else "yes",
        }
    raise ValueError(f"no mix spec row for {use!r}")


def load_factors(path=FACTORS_CSV):
    """The mix table; a region with its own table uses that one whole (its classes differ)."""
    return region.rows(region.overlay(path) or path)


def match_factor(factors, spec):
    """Pick the EPD row with the same strength and air, preferring the
    same exposure class. Plain GU cement, no fly ash: the drawings name no
    supplementary materials (those rows are swap options)."""
    candidates = [
        row
        for row in factors
        if int(row["strength_mpa"]) == spec["strength_mpa"]
        and row["air"] == spec["air"]
        and row["fly_ash_pct"] == "0"
    ]
    exact = [row for row in candidates if row["exposure"] == spec["exposure"]]
    if exact:
        return exact[0]
    generic = [row for row in candidates if not row["exposure"]]
    if generic:
        return generic[0]
    if region.current() != "CA":  # other regions class concrete differently: the first plain mix strong enough
        plain = sorted((r for r in factors if r["fly_ash_pct"] in ("0", "")), key=lambda r: int(r["strength_mpa"]))
        plain = [r for r in plain if r["air"] == spec["air"]] or plain  # air-entrained where the table splits it
        if plain:
            return next((r for r in plain if int(r["strength_mpa"]) >= spec["strength_mpa"]), plain[-1])
    raise ValueError(f"no carbon factor for {spec}")


def concrete_takeoff(pdf_path):
    doc = pymupdf.open(pdf_path)
    page_index = find_foundation_plan(pdf_path)
    page = doc[page_index]

    scale = view_scale(page, "FOUNDATION PLAN")
    mm_per_pt = PT_TO_MM * scale
    m2_per_pt2 = (mm_per_pt / 1000) ** 2

    beam = concrete_outline(page)
    slab = slab_outline(beam)

    beam_depth = (
        note_value(page, r"\d+\s*x\s*(\d+)\s*DP\.?\s*CONC\.?\s*GRADE BEAM") / 1000
    )
    slab_thickness = note_value(page, r"(\d+)\s*mm THICK CONCRETE SLAB") / 1000

    result = {
        "page": page_index + 1,
        "scale": scale,
        "scale_check": check_scale(page, beam, mm_per_pt),
        "lines": [
            {
                "element": "Grade beam",
                "plan_area_m2": beam.area * m2_per_pt2,
                "depth_m": beam_depth,
                "mix": mix_spec(doc, "GRADE BEAMS"),
            },
            {
                "element": "Slab on grade",
                "plan_area_m2": slab.area * m2_per_pt2,
                "depth_m": slab_thickness,
                "mix": mix_spec(doc, "INTERIOR SLABS ON GRADE"),
            },
        ],
    }
    factors = load_factors()
    for line in result["lines"]:
        line["volume_m3"] = line["plan_area_m2"] * line["depth_m"]
        line["factor"] = match_factor(factors, line["mix"])
        line["kgco2e"] = line["volume_m3"] * float(line["factor"]["gwp_kgco2e_per_m3"])
    doc.close()
    return result


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.concrete <drawings.pdf>")

    result = concrete_takeoff(sys.argv[1])
    print(f"Foundation plan on page {result['page']}, scale 1:{result['scale']}")
    for dimension, measured, error in result["scale_check"]:
        print(
            f"  scale check: drawn {dimension} mm, measured {measured:.0f} mm ({error:+.2f}%)"
        )
    print()
    print(
        f"{'element':<16}{'area m2':>9}{'depth m':>9}{'volume m3':>11}"
        f"{'mix':>14}{'kgCO2e/m3':>11}{'kgCO2e':>9}"
    )
    total_m3 = total_kg = 0.0
    for line in result["lines"]:
        mix = line["mix"]
        total_m3 += line["volume_m3"]
        total_kg += line["kgco2e"]
        print(
            f"{line['element']:<16}{line['plan_area_m2']:>9.2f}"
            f"{line['depth_m']:>9.3f}{line['volume_m3']:>11.2f}"
            f"{mix['strength_mpa']:>6} MPa {mix['exposure']:<3}"
            f"{float(line['factor']['gwp_kgco2e_per_m3']):>11.1f}{line['kgco2e']:>9.0f}"
        )
    print(f"{'Total':<34}{total_m3:>11.2f}{'':>25}{total_kg:>9.0f}")
    print()
    print("Carbon factors (A1-A3, cradle to gate):")
    for line in result["lines"]:
        f = line["factor"]
        print(
            f"  {line['element']}: {f['mix']}, {f['source']}, "
            f"{f['epd_id']} table {f['table']}, valid to {f['valid_until']}"
        )
    print("Sizes and mixes are read from the drawing notes (inferred);")
    print("plan areas are measured from vector geometry.")
