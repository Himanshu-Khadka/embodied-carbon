"""Rebar and screw pile steel (Phase 3).

Bar sizes, spacings, laps and cover come from the structural notes
(S101, S105, S201, S401); lengths come from the measured grade beam and
slab outlines. Pile count and loads are read from the foundation plan.
"""

import csv
import math
import re
import sys
from pathlib import Path

import pymupdf

from embodied_carbon.concrete import (
    PT_TO_MM,
    concrete_outline,
    find_foundation_plan,
    slab_outline,
    view_scale,
)
from embodied_carbon.intake import find_sheet
from embodied_carbon.specs import pile_specs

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


def need(pattern, text, what):
    match = re.search(pattern, text)
    if not match:
        raise ValueError(f"{what} not found on the drawings: {pattern}")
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


def runs_with_laps(length, size, laps):
    """Bar length including lap splices for a continuous run."""
    n_laps = max(math.ceil(length / STOCK_LENGTH_M) - 1, 0)
    return length + n_laps * laps[size]


def rebar_takeoff(doc, pdf_path, notes):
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
        r"(\d+)\s*x\s*(\d+)\s*DP\.? CONC\.? GRADE BEAM", s201, "grade beam"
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

    def add(element, size, count, length, source):
        lines.append(
            {
                "element": element,
                "size": size,
                "count": count,
                "length_m": length,
                "source": source,
            }
        )

    n, size = need(r"(\d+)-(\d+)M T\.?\s*&\s*B\.? CONT", s201, "beam top/bottom bars")
    add(
        "beam top + bottom bars",
        size,
        2 * n,
        runs_with_laps(beam_length, size, laps),
        "S201",
    )
    add("beam corner bars", size, 2 * n * corners, 2 * laps[size], "S102 corner lap")

    size, spacing = need(r"(\d+)M @ (\d+) O/C MIDDLE E\.?F", s201, "beam side bars")
    rows = math.ceil((depth - 2 * cover) / (spacing / 1000)) - 1
    add(
        "beam side bars (each face)",
        size,
        2 * rows,
        runs_with_laps(beam_length, size, laps),
        "S201",
    )
    add(
        "side bar corner bars",
        size,
        2 * rows * corners,
        2 * laps[size],
        "S102 corner lap",
    )

    size, spacing = need(r"(\d+)M @ (\d+) O/C STIRRUPS", s201, "stirrups")
    hook = max(6 * BARS[size][1], 60) / 1000  # CSA A23.1 135 deg hook extension
    loop = 2 * (width - 2 * cover) + 2 * (depth - 2 * cover) + 2 * hook
    add(
        "beam stirrups",
        size,
        math.ceil(beam_length / (spacing / 1000)) + 1,
        loop,
        "S201",
    )

    size, spacing = need(r"(\d+)M @ (\d+) EACH WAY", s201, "slab mesh")
    slab_area = slab.area * to_m**2
    mesh = 2 * slab_area / (spacing / 1000)  # both directions
    add(
        "slab bars, each way",
        size,
        1,
        mesh * (1 + laps[size] / STOCK_LENGTH_M),
        "S201 note 7",
    )

    size, spacing, dowel = need(
        r"(\d+)M @ (\d+)mm O/C\. TOP x (\d+)mm LG", s401, "slab dowels"
    )
    perimeter = sum(b.exterior.length for b in bays) * to_m
    add(
        "slab-to-beam dowels",
        size,
        math.ceil(perimeter / (spacing / 1000)),
        dowel / 1000,
        "S401",
    )

    for line in lines:
        line["kg"] = line["count"] * line["length_m"] * BARS[line["size"]][0]
    return lines


def pile_takeoff(doc, pdf_path, notes, pile_length, helix_mm):
    s201 = " ".join(doc[find_foundation_plan(pdf_path)].get_text().split())
    s101 = text_of(doc, pdf_path, "TYPICAL NOTES")
    s105 = text_of(doc, pdf_path, "STRUCTURAL SPECIFICATIONS")
    s401 = text_of(doc, pdf_path, "TYPICAL FOUNDATION SECTIONS")

    count = len(re.findall(r"Pf = \d+\s*kN", s201))
    (min_dia,) = need(r"MINIMUM PILE SHAFT DIAMETER OF (\d+)mm", s101, "pile diameter")
    table = re.search(r"MIN\. WALL THICK \(mm\) ((?:\d+\.\d+ )+)", s105)
    values = [float(v) for v in table.group(1).split()]
    pipes = list(zip(values[::2], values[1::2]))  # (diameter, wall) pairs
    dia, wall = min((p for p in pipes if p[0] >= min_dia), key=lambda p: p[0])
    (helix_t,) = need(
        r"MINIMUM THICKNESS OF \d+/\d+\" \((\d+\.?\d*)mm\)", s105, "helix"
    )
    cap_w, cap_l, cap_t = need(
        r"(\d+)x(\d+)x(\d+)mm THICK STEEL CAP PLATE", s401, "cap plate"
    )
    studs, stud_d, stud_l = need(r"(\d+)-Ø(\d+)mm N\. STUDS x (\d+)mm", s401, "studs")
    notes.append(f"S201: {count} screw piles (counted from pile loads)")
    notes.append(f"S101/S105: shaft >= {min_dia} mm -> {dia} x {wall} mm pipe")
    notes.append(
        f"S401: cap plate {cap_w}x{cap_l}x{cap_t} mm, {studs} studs {stud_d}x{stud_l} mm"
    )
    notes.append(
        f"Pile length {pile_length:g} m, 1 helix {helix_mm:g} mm x {helix_t} mm"
    )

    shaft = math.pi * (dia - wall) / 1000 * wall / 1000 * pile_length * STEEL_KG_M3
    helix = math.pi / 4 * ((helix_mm / 1000) ** 2 - (dia / 1000) ** 2) * helix_t / 1000
    cap = cap_w * cap_l * cap_t / 1e9
    stud = studs * math.pi / 4 * (stud_d / 1000) ** 2 * stud_l / 1000
    return [
        {
            "element": "pile shafts + helices",
            "material": "steel_pipe",
            "count": count,
            "kg": count * (shaft + helix * STEEL_KG_M3),
        },
        {
            "element": "pile cap plates + studs",
            "material": "steel_plate",
            "count": count,
            "kg": count * (cap + stud) * STEEL_KG_M3,
        },
    ]


def load_factors(path=FACTORS_CSV):
    with open(path, newline="") as f:
        return {row["material"]: row for row in csv.DictReader(f)}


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


def steel_takeoff(pdf_path, pile_length=None, helix_mm=None):
    doc = pymupdf.open(pdf_path)
    notes = []
    rebar = rebar_takeoff(doc, pdf_path, notes)
    sizes = pile_sizes(pdf_path, pile_length, helix_mm)
    piles = pile_takeoff(doc, pdf_path, notes, sizes["length_m"], sizes["helix_mm"])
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
        "piles": piles,
        "pile": sizes,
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
