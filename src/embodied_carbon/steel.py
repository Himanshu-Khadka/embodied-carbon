"""Rebar and screw pile steel (Phase 3).

Bar sizes, spacings, laps and cover come from the structural notes
(S101, S105, S201, S401); lengths come from the measured grade beam and
slab outlines. Pile count and loads are read from the foundation plan.
"""

import math
import re
import sys
from pathlib import Path

import pymupdf

from embodied_carbon import region
from embodied_carbon.concrete import (
    PT_TO_MM,
    concrete_outline,
    find_foundation_plan,
    slab_outline,
    view_scale,
)
from embodied_carbon.intake import find_sheet
from embodied_carbon.piles import apply_sizes, describe, pile_types
from embodied_carbon.specs import LEFT_OPEN, pile_specs, words_of

FACTORS_CSV = Path(__file__).resolve().parents[2] / "data/factors/steel.csv"
STEEL_KG_M3 = 7850
# CSA G30.18 nominal mass (kg/m) and diameter (mm) of each bar size.
BARS = {
    10: (0.785, 11.3),
    15: (1.570, 16.0),
    20: (2.355, 19.5),
    25: (3.925, 25.2),
    30: (5.495, 29.9),
    35: (7.850, 35.7),
}

# Not on the drawings. Printed with the results; override on the command line.
STOCK_LENGTH_M = 12.0  # bar length as delivered, sets how many laps a run needs
# Pile length and helix are usually left to the pile supplier. They are read
# from the drawings when written there (pile schedule, notes); these are the
# fallbacks, marked assumed.
PILE_LENGTH_M = 6.0
HELIX_MM = 356


def text_of(doc, pdf_path, title):
    index, _ = find_sheet(pdf_path, title, "S")
    return " ".join(doc[index].get_text().split())


def need(pattern, text, what, said=None, sheet=""):
    """Numbers of the first match; said (a list) collects the exact words
    with the sheet they are on, for the row's note."""
    match = re.search(pattern, text)
    if not match:
        raise ValueError(f"{what} not found on the drawings: {pattern}")
    if said is not None:
        said.append(f'{sheet} "{match.group(0)}"')
    return [int(float(g)) if "." not in g else float(g) for g in match.groups()]


def lap_table(s101):
    """{bar size: tension lap m} from the S101 lap splice table."""
    rows = re.findall(r"(\d+)M \d+\" \((\d+)mm\) \d+\" \((\d+)mm\)", s101)
    return {int(size): int(lap) / 1000 for size, _, lap in rows}


def beam_cover(page):
    """Clear cover for grade beams from the S101 concrete cover schedule."""
    for schedule in page.search_for("CONCRETE COVER SCHEDULE"):
        for label in page.search_for("GRADE BEAMS"):
            if 0 < label.y0 - schedule.y1 < 120:
                row = pymupdf.Rect(label.x1, label.y0 - 2, label.x1 + 300, label.y1 + 2)
                match = re.search(r"(\d+)\s*mm", page.get_textbox(row))
                if match:
                    return int(match.group(1)) / 1000
    raise ValueError("grade beam cover not found in the cover schedule")


def stock_laps(length, size, laps):
    """Metres of lap splice a continuous run needs when bars come in stock
    lengths (the stock length is not on the drawings)."""
    return max(math.ceil(length / STOCK_LENGTH_M) - 1, 0) * laps[size]


def rebar_takeoff(doc, pdf_path, notes, said=None):
    """Bars by element. said (a list) collects the bar marks as written."""
    said = [] if said is None else said
    index = find_foundation_plan(pdf_path)
    page = doc[index]
    s201 = " ".join(page.get_text().split())
    s101_page = doc[find_sheet(pdf_path, "TYPICAL NOTES", "S")[0]]
    s101 = " ".join(s101_page.get_text().split())
    s401 = text_of(doc, pdf_path, "TYPICAL FOUNDATION SECTIONS")

    mm_per_pt = PT_TO_MM * view_scale(page, "FOUNDATION PLAN")
    to_m = mm_per_pt / 1000
    beam = concrete_outline(page)
    slab = slab_outline(beam)
    bays = list(getattr(slab, "geoms", [slab]))
    corners = sum(len(b.simplify(100 / mm_per_pt).exterior.coords) - 1 for b in bays)

    width, depth = need(
        r"(\d+)\s*x\s*(\d+)\s*DP\.? CONC\.? GRADE BEAM", s201, "grade beam", said, "S201"
    )
    width, depth = width / 1000, depth / 1000
    beam_length = beam.area * to_m**2 / width  # centreline length
    cover = beam_cover(s101_page)
    laps = lap_table(s101)
    notes.append(
        f"S201: {width * 1000:.0f}x{depth * 1000:.0f} grade beam, "
        f"centreline {beam_length:.2f} m, {corners} corners"
    )
    notes.append(
        f"S101: grade beam cover {cover * 1000:.0f} mm, "
        f"tension laps {', '.join(f'{s}M {v * 1000:.0f}' for s, v in laps.items())}"
    )

    lines = []

    def add(element, size, count, length, source, lap_m=0.0):
        """lap_m: metres per bar that are stock-length lap splices."""
        lines.append(
            {
                "element": element,
                "size": size,
                "count": count,
                "length_m": length + lap_m,
                "source": source,
                "lap_m": lap_m,
            }
        )

    n, size = need(r"(\d+)-(\d+)M T\.?\s*&\s*B\.? CONT", s201, "beam top/bottom bars", said, "S201")
    add(
        "beam top + bottom bars",
        size,
        2 * n,
        beam_length,
        "S201",
        stock_laps(beam_length, size, laps),
    )
    add("beam corner bars", size, 2 * n * corners, 2 * laps[size], "S102 corner lap")

    size, spacing = need(r"(\d+)M @ (\d+) O/C MIDDLE E\.?F", s201, "beam side bars", said, "S201")
    rows = math.ceil((depth - 2 * cover) / (spacing / 1000)) - 1
    add(
        "beam side bars (each face)",
        size,
        2 * rows,
        beam_length,
        "S201",
        stock_laps(beam_length, size, laps),
    )
    add(
        "side bar corner bars",
        size,
        2 * rows * corners,
        2 * laps[size],
        "S102 corner lap",
    )

    size, spacing = need(r"(\d+)M @ (\d+) O/C STIRRUPS", s201, "stirrups", said, "S201")
    hook = max(6 * BARS[size][1], 60) / 1000  # CSA A23.1 135 deg hook extension
    loop = 2 * (width - 2 * cover) + 2 * (depth - 2 * cover) + 2 * hook
    add(
        "beam stirrups",
        size,
        math.ceil(beam_length / (spacing / 1000)) + 1,
        loop,
        "S201",
    )

    size, spacing = need(r"(\d+)M @ (\d+) EACH WAY", s201, "slab mesh", said, "S201")
    slab_area = slab.area * to_m**2
    mesh = 2 * slab_area / (spacing / 1000)  # both directions
    add(
        "slab bars, each way",
        size,
        1,
        mesh,
        "S201 note 7",
        mesh * laps[size] / STOCK_LENGTH_M,
    )

    size, spacing, dowel = need(
        r"(\d+)M @ (\d+)mm O/C\. TOP x (\d+)mm LG", s401, "slab dowels", said, "S401"
    )
    perimeter = sum(b.exterior.length for b in bays) * to_m
    add(
        "slab-to-beam dowels",
        size,
        math.ceil(perimeter / (spacing / 1000)),
        dowel / 1000,
        "S401",
    )

    said.append(
        f"S101 cover {cover * 1000:.0f} mm and lap splice table; S102 corner bars; "
        f"bars counted over the measured beam ({beam_length:.1f} m) and slab ({slab_area:.0f} m2)"
    )
    for line in lines:
        line["kg"] = line["count"] * line["length_m"] * BARS[line["size"]][0]
        line["lap_kg"] = line["count"] * line["lap_m"] * BARS[line["size"]][0]
    return lines


def pile_takeoff(doc, pdf_path, notes, found, sizes=None):
    """Pile steel by type (piles.py): one line per type for shafts and
    helices, one for all cap plates and studs. found: pile_sizes() (length
    and helix read from the notes or given); sizes: per-type changes,
    {"all": {...}, "P1": {...}}."""
    plan_index = find_foundation_plan(pdf_path)
    s201 = " ".join(doc[plan_index].get_text().split())
    s101 = text_of(doc, pdf_path, "TYPICAL NOTES")
    s105 = text_of(doc, pdf_path, "STRUCTURAL SPECIFICATIONS")
    s401 = text_of(doc, pdf_path, "TYPICAL FOUNDATION SECTIONS")

    (min_dia,) = need(r"MINIMUM PILE SHAFT DIAMETER OF (\d+)mm", s101, "pile diameter")
    table = re.search(r"MIN\. WALL THICK \(mm\) ((?:\d+\.\d+ )+)", s105)
    pipes = None
    if table:
        values = [float(v) for v in table.group(1).split()]
        pipes = list(zip(values[::2], values[1::2]))  # (diameter, wall) pairs
    (helix_t,) = need(
        r"MINIMUM THICKNESS OF \d+/\d+\" \((\d+\.?\d*)mm\)", s105, "helix"
    )
    cap_w, cap_l, cap_t = need(
        r"(\d+)x(\d+)x(\d+)mm THICK STEEL CAP PLATE", s401, "cap plate"
    )
    studs, stud_d, stud_l = need(r"(\d+)-Ø(\d+)mm N\. STUDS x (\d+)mm", s401, "studs")
    schedule_page, schedule_text = None, ""
    for i, page in enumerate(doc):
        text = " ".join(page.get_text().split())
        if "PILE SCHEDULE" in text:
            schedule_page, schedule_text = i + 1, text
            break
    s105_page = find_sheet(pdf_path, "STRUCTURAL SPECIFICATIONS", "S")[0] + 1
    read = {
        "length": (found["length_m"], found["length_page"]),
        "helix": (found["helix_mm"], found["helix_page"]),
        "helix_t": (helix_t, s105_page),
    }
    read = {k: v for k, v in read.items() if v[1] not in (None, "given")}
    types = pile_types(s201, read, schedule_page, schedule_text, pipes, min_dia)
    given = {"all": {}}
    if found["length_page"] == "given":
        given["all"]["length_m"] = found["length_m"]
    if found["helix_page"] == "given":
        given["all"]["helix_mm"] = found["helix_mm"]
    types = apply_sizes(types, given)
    types = apply_sizes(types, sizes)
    count = sum(t["count"] for t in types)
    notes.append(f"S201: {count} screw piles in {len(types)} type(s)")
    for t in types:
        notes.append(f"{t['id']} ({t['label']}): {t['count']} piles, {describe(t)}")
    notes.append(
        f"S401: cap plate {cap_w}x{cap_l}x{cap_t} mm, {studs} studs {stud_d}x{stud_l} mm"
    )

    cap = cap_w * cap_l * cap_t / 1e9
    stud = studs * math.pi / 4 * (stud_d / 1000) ** 2 * stud_l / 1000
    lines = [
        {
            "element": f"pile shafts + helices {t['id']}",
            "material": "steel_pipe",
            "count": t["count"],
            "kg": t["count"] * t["kg_each"],
            "type": t,
        }
        for t in types
    ]
    lines.append(
        {
            "element": "pile cap plates + studs",
            "material": "steel_plate",
            "count": count,
            "kg": count * (cap + stud) * STEEL_KG_M3,
        }
    )
    return lines


def load_factors(path=FACTORS_CSV):
    factors = {row["material"]: row for row in region.rows(path)}
    if local := region.overlay(path):
        factors.update({row["material"]: row for row in region.rows(local)})
    return factors


def pile_sizes(pdf_path, pile_length=None, helix_mm=None):
    """Pile length and helix: given on the command line, else read off the
    drawings, else the fallback. Each with where it came from: a page
    number, "given" or None (assumed)."""
    read = pile_specs(pdf_path)

    def pick(given, found, fallback):
        if given is not None:
            return float(given), "given"
        if found:
            return found
        return fallback, None

    length, length_page = pick(pile_length, read["length"], PILE_LENGTH_M)
    helix, helix_page = pick(helix_mm, read["helix"], HELIX_MM)
    return {
        "length_m": length,
        "length_page": length_page,
        "helix_mm": helix,
        "helix_page": helix_page,
    }


def steel_takeoff(pdf_path, pile_length=None, helix_mm=None, pile_sizes_given=None):
    doc = pymupdf.open(pdf_path)
    notes = []
    said = []
    rebar = rebar_takeoff(doc, pdf_path, notes, said)
    sizes = pile_sizes(pdf_path, pile_length, helix_mm)
    piles = pile_takeoff(doc, pdf_path, notes, sizes, pile_sizes_given)
    factors = load_factors()
    rebar_kg = sum(line["kg"] for line in rebar)
    totals = {"rebar": rebar_kg}
    for pile in piles:
        totals[pile["material"]] = totals.get(pile["material"], 0) + pile["kg"]
    carbon = {
        m: kg / 1000 * float(factors[m]["gwp_kgco2e_per_tonne"])
        for m, kg in totals.items()
    }
    doc.close()
    return {
        "rebar": rebar,
        # the bar marks as written, and the part of the rebar that is lap
        # splices at the assumed stock length (not on the drawings)
        "rebar_said": "; ".join(said),
        "rebar_lap_kg": sum(line["lap_kg"] for line in rebar),
        "piles": piles,
        # where the drawings say the pile supplier sets the sizes: (page, words)
        "pile_left_open": words_of(pdf_path, LEFT_OPEN["pile"]),
        "pile": sizes,
        "pile_types": [p["type"] for p in piles if "type" in p],
        "notes": notes,
        "totals": totals,
        "carbon": carbon,
        "factors": factors,
    }


if __name__ == "__main__":
    args = sys.argv[1:]
    if len(args) not in (1, 3):
        sys.exit(
            "usage: python -m embodied_carbon.steel <drawings.pdf> "
            "[pile_length_m helix_mm]"
        )
    extra = (float(args[1]), float(args[2])) if len(args) == 3 else ()
    r = steel_takeoff(args[0], *extra)
    print("Read from the drawings:")
    for note in r["notes"]:
        print(f"  {note}")
    print()
    print(f"{'rebar':<30}{'bar':>5}{'count':>7}{'each m':>9}{'kg':>8}  source")
    for line in r["rebar"]:
        print(
            f"{line['element']:<30}{line['size']:>4}M{line['count']:>7}"
            f"{line['length_m']:>9.2f}{line['kg']:>8.0f}  {line['source']}"
        )
    print(f"{'Rebar total':<51}{r['totals']['rebar']:>8.0f}")
    print()
    for pile in r["piles"]:
        print(f"{pile['element']:<30}{pile['count']:>12}{pile['kg']:>17.0f}")
    print()
    print(f"{'material':<14}{'kg':>8}{'kgCO2e':>9}   source")
    for material, kg in r["totals"].items():
        f = r["factors"][material]
        print(
            f"{material:<14}{kg:>8.0f}{r['carbon'][material]:>9.0f}   "
            f"{f['source']}, {f['epd_id']}, valid to {f['valid_until']}"
        )
    print(f"{'Steel total':<22}{sum(r['carbon'].values()):>9.0f} kgCO2e")
    print(f"Laps assume {STOCK_LENGTH_M:g} m stock bars (not on drawings).")
