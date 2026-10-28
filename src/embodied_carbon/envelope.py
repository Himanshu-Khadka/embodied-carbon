"""Envelope materials and carbon (Phase 2, step 5).

Multiplies the measured wall, roof and floor areas by the layer recipes
from the A003 assembly table, turns each layer into a material volume,
and applies A1-A3 carbon factors from data/factors/materials.csv.

Framing is counted piece by piece from the structural notes (stud size
and spacing, plates, opening columns and headers, joists, blocking).
"""

import csv
import math
import re
import sys
from pathlib import Path

import pymupdf

from embodied_carbon.assemblies import parse_assemblies
from embodied_carbon.concrete import concrete_takeoff
from embodied_carbon.intake import find_sheet
from embodied_carbon.openings import opening_takeoff
from embodied_carbon.roof import roof_takeoff
from embodied_carbon.steel import steel_takeoff
from embodied_carbon.walls import wall_takeoff

FACTORS_CSV = Path(__file__).resolve().parents[2] / "data/factors/materials.csv"
LUMBER_DEPTH_MM = {4: 89, 6: 140, 8: 184, 10: 235, 12: 286}  # 2x? -> actual depth
SHEET_HEIGHT_M = 2.44  # 1220 x 2440 sheathing: blocking at horizontal edges

# Used only when the drawings don't give a value. Printed with the results.
DEFAULTS = {"spacing_mm": 400, "plates": 3, "column_plies": 4, "header_plies": 3}

# First match wins. (keywords, material, which part of the layer is solid)
RULES = [
    (("PLACE HOLDER", "PLACEHOLDER"), None, None),
    (("CONCRETE", "GRADE BEAM"), "concrete", None),  # counted in concrete.py
    (("STRAPPING", "FURRING"), "softwood_lumber", "strapping"),
    (("STUD FRAMING", "ROOF FRAMING"), "softwood_lumber", "framing"),
    (("PLYWOOD",), "softwood_plywood", "full"),
    (("GYPSUM",), "gypsum_board_type_x", "full"),
    (("GLASS FIBRE BATT",), "fibreglass_batt", "cavity"),
    (("IN-FILL - SEMI-RIGID MINERAL FIBRE",), "mineral_wool_batt", "cavity"),
    (("MINERAL FIBRE",), "mineral_wool_board", "full"),
    (("RIGID INSULATION",), "xps_insulation", "full"),
]


def load_factors(path=FACTORS_CSV):
    with open(path, newline="") as f:
        return {row["material"]: row for row in csv.DictReader(f)}


def kg_per_m3(factor):
    return float(factor["gwp_kgco2e"]) / float(factor["declared_volume_m3"])


def classify(layer_text):
    for keywords, material, part in RULES:
        if any(k in layer_text for k in keywords):
            return material, part
    return None, None


def find(pattern, text, source, notes, default):
    """First regex match as ints; records where each value came from."""
    match = re.search(pattern, text)
    if match:
        notes.append(f"{source}: {' '.join(match.group(0).split())}")
        return tuple(int(g) for g in match.groups())
    notes.append(f"NOT ON DRAWINGS, default used: {default}")
    return default


def framing_rules(doc, pdf_path, notes):
    """Wall and roof framing read from S101 notes, S103 details, S301 plans."""
    s101 = doc[find_sheet(pdf_path, "TYPICAL NOTES", "S")[0]].get_text()
    details = " ".join(
        page.get_text() for page in doc if "WALL DOUBLE TOP PLATE" in page.get_text()
    )
    s301 = doc[find_sheet(pdf_path, "FRAMING PLANS", "S")[0]].get_text()

    depth, spacing = find(
        r"WOOD STUDS? WALLS?\s*-\s*38\s*x\s*(\d+)\s*@\s*(\d+)",
        s101,
        "S101",
        notes,
        (140, DEFAULTS["spacing_mm"]),
    )
    (columns,) = find(
        rf"(\d)-38x{depth}\s*\(.*?\)\s*EACH SIDE OF ALL OPENINGS",
        s101,
        "S101",
        notes,
        (DEFAULTS["column_plies"],),
    )
    header_plies, header_depth = find(
        rf"BUILT-UP BEAMS\s*-\s*(\d)-38x(\d+)\s*ABOVE ALL OPENINGS IN 38x{depth}",
        s101,
        "S101",
        notes,
        (DEFAULTS["header_plies"], 235),
    )
    plates = 3 if "DOUBLE" in details and "TOP PLATE" in details else DEFAULTS["plates"]
    notes.append(
        f"S103: {'double top plate + bottom plate' if plates == 3 else 'plates'}"
    )
    blocking = "PROVIDE BLOCKING AT ALL HORIZONTAL" in s101

    joist_depth, joist_spacing = LUMBER_DEPTH_MM[10], DEFAULTS["spacing_mm"]
    for size, sp in re.findall(r"\b2x(\d+)\s*@\s*(\d+)\s*mm", s301):
        if int(size) >= 8:
            joist_depth, joist_spacing = LUMBER_DEPTH_MM[int(size)], int(sp)
            notes.append(f"S301: 2x{size} @ {sp}mm O/C (roof joists)")
            break
    return {
        "stud_depth": depth,
        "stud_spacing": spacing,
        "columns": columns,
        "header_plies": header_plies,
        "header_depth": header_depth,
        "plates": plates,
        "sheathing_blocking": blocking,
        "joist_depth": joist_depth,
        "joist_spacing": joist_spacing,
    }


def wall_framing(walls, openings, f):
    """Lumber in the exterior walls: [(piece, count, total length m, depth mm)]."""
    spacing = f["stud_spacing"] / 1000
    stud = walls["height_m"] - f["plates"] * 0.038
    studs = sum(math.ceil(length / spacing) + 1 for length in walls["wall_lengths_m"])
    pieces = {
        "studs": [studs, studs * stud, f["stud_depth"]],
        "plates": [f["plates"], f["plates"] * walls["perimeter_m"], f["stud_depth"]],
        "opening columns": [0, 0.0, f["stud_depth"]],
        "opening headers": [0, 0.0, f["header_depth"]],
        "cripples above/below": [0, 0.0, f["stud_depth"]],
    }
    if f["sheathing_blocking"] and walls["height_m"] > SHEET_HEIGHT_M:
        pieces["sheathing blocking"] = [1, walls["perimeter_m"], f["stud_depth"]]

    def add(name, count, length):
        pieces[name][0] += count
        pieces[name][1] += count * length

    for o in openings:
        width, height, n = o["width_mm"] / 1000, o["height_mm"] / 1000, o["count"]
        replaced = math.floor(width / spacing)  # studs that fall inside the opening
        add("opening columns", n * 2 * f["columns"], stud)
        add("opening headers", n * f["header_plies"], width + 2 * f["columns"] * 0.038)
        add(
            "cripples above/below",
            n * replaced,
            max(stud - height - f["header_depth"] / 1000, 0),
        )
        add("studs", -n * replaced, stud)
    return [(name, *values) for name, values in pieces.items()]


def roof_framing(roof, f):
    """Joists run down the slope (short side); blocked at both bearing walls."""
    short, long = sorted(roof["outline_m"])
    joists = math.ceil(long / (f["joist_spacing"] / 1000)) + 1
    return [
        ("joists", joists, joists * short * roof["slope_factor"], f["joist_depth"]),
        ("blocking at bearing walls", 2, 2 * long, f["joist_depth"]),
    ]


def pieces_m3(pieces):
    return sum(length * 0.038 * depth / 1000 for _, _, length, depth in pieces)


def assembly_lines(tag, assembly, area_m2, framing_m3, framing_depth_mm):
    """One line per layer: material, volume and carbon."""
    lines = []
    for layer in assembly["layers"]:
        text = layer["material"].upper()
        material, part = classify(text)
        if material == "concrete":
            continue
        thickness = layer["thickness_mm"]
        if part == "framing":
            thickness = thickness or framing_depth_mm
        if material is None or not thickness:
            lines.append(
                {"assembly": tag, "layer": layer["material"], "material": None}
            )
            continue
        layer_m3 = area_m2 * thickness / 1000
        note = ""
        if part == "framing":
            volume = framing_m3
        elif part == "strapping":
            spacing = re.search(r"@\s*(\d+)\s*MM", text)
            if not spacing:
                note = f"spacing not on drawings, {DEFAULTS['spacing_mm']} used"
            volume = (
                layer_m3
                * 38
                / (int(spacing.group(1)) if spacing else DEFAULTS["spacing_mm"])
            )
        elif part == "cavity" or "CAVITY" in text:
            volume = layer_m3 - framing_m3  # insulation fills what framing doesn't
        else:
            volume = layer_m3
        lines.append(
            {
                "assembly": tag,
                "layer": layer["material"],
                "material": material,
                "thickness_mm": thickness,
                "solid": volume / layer_m3,
                "volume_m3": volume,
                "note": note,
            }
        )
    return lines


def envelope_takeoff(pdf_path):
    doc = pymupdf.open(pdf_path)
    assemblies = parse_assemblies(pdf_path)
    walls = wall_takeoff(pdf_path)
    roof = roof_takeoff(pdf_path)
    beam, slab = concrete_takeoff(pdf_path)["lines"]
    concrete_kg = beam["kgco2e"] + slab["kgco2e"]

    notes = []
    f = framing_rules(doc, pdf_path, notes)
    wall_pieces = wall_framing(walls, opening_takeoff(pdf_path)["lines"], f)
    roof_pieces = roof_framing(roof, f)

    parts = [
        (
            walls["wall_type"],
            walls["net_area_m2"],
            pieces_m3(wall_pieces),
            f["stud_depth"],
        ),
        (
            roof["roof_type"],
            roof["roof_area_m2"],
            pieces_m3(roof_pieces),
            f["joist_depth"],
        ),
        ("F1", slab["plan_area_m2"], 0.0, None),
        ("N1", walls["perimeter_m"] * beam["depth_m"], 0.0, None),
    ]
    factors = load_factors()
    lines = []
    for tag, area, framing_m3, depth in parts:
        lines += assembly_lines(tag, assemblies[tag], area, framing_m3, depth)
    for line in lines:
        if line["material"]:
            line["kgco2e"] = line["volume_m3"] * kg_per_m3(factors[line["material"]])
    doc.close()
    return {
        "lines": lines,
        "factors": factors,
        "areas": {tag: area for tag, area, _, _ in parts},
        "pieces": {"wall": wall_pieces, "roof": roof_pieces},
        "notes": notes,
        "concrete_kg": concrete_kg,
        "steel": steel_takeoff(pdf_path)["carbon"],
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.envelope <drawings.pdf>")

    r = envelope_takeoff(sys.argv[1])
    for tag, area in r["areas"].items():
        print(f"{tag:<4} area {area:7.1f} m2")
    print("Framing rules read from the drawings:")
    for note in r["notes"]:
        print(f"  {note}")
    print()
    print(f"{'framing piece':<32}{'count':>6}{'total m':>9}{'size':>9}{'m3':>7}")
    for where, pieces in r["pieces"].items():
        for name, n, length, depth in pieces:
            m3 = length * 0.038 * depth / 1000
            print(
                f"{where + ' ' + name:<32}{n:>6}{length:>9.1f}{'38x' + str(depth):>9}{m3:>7.2f}"
            )
    print()
    print(f"{'asm':<5}{'layer':<44}{'mm':>5}{'solid':>7}{'m3':>8}{'kgCO2e':>9}")
    skipped = []
    for line in r["lines"]:
        if not line["material"]:
            skipped.append(f"{line['assembly']} {line['layer']}")
            continue
        print(
            f"{line['assembly']:<5}{line['layer'][:43]:<44}{line['thickness_mm']:>5.0f}"
            f"{line['solid']:>7.0%}{line['volume_m3']:>8.2f}{line['kgco2e']:>9.0f}"
            + (f"  * {line['note']}" if line["note"] else "")
        )
    print()
    totals = {}
    for line in r["lines"]:
        if line["material"]:
            m3, kg = totals.get(line["material"], (0.0, 0.0))
            totals[line["material"]] = (m3 + line["volume_m3"], kg + line["kgco2e"])
    print(f"{'material':<22}{'m3':>8}{'kgCO2e':>9}   source")
    for material, (m3, kg) in sorted(totals.items(), key=lambda t: -t[1][1]):
        f = r["factors"][material]
        print(
            f"{material:<22}{m3:>8.2f}{kg:>9.0f}   {f['source']}, {f['epd_id']}, "
            f"valid to {f['valid_until']}"
        )
    envelope_kg = sum(kg for _, kg in totals.values())
    print(f"{'Envelope total':<30}{envelope_kg:>9.0f}")
    print(f"{'Concrete (Phase 1)':<30}{r['concrete_kg']:>9.0f}")
    steel = r["steel"]
    print(f"{'Rebar':<30}{steel['rebar']:>9.0f}")
    print(
        f"{'Screw piles (length assumed)':<30}{steel['steel_pipe'] + steel['steel_plate']:>9.0f}"
    )
    total = envelope_kg + r["concrete_kg"] + sum(steel.values())
    print(f"{'Total so far, A1-A3':<30}{total:>9.0f} kgCO2e")
    print()
    print("Not counted yet (no factor, or no thickness on A003):")
    for item in skipped:
        print(f"  {item}")
