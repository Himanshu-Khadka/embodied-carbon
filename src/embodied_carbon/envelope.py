"""Envelope materials and carbon (Phase 2, step 5).

Multiplies the measured wall, roof and floor areas by the layer recipes
from the A003 assembly table, turns each layer into a material volume,
and applies A1-A3 carbon factors from data/factors/materials.csv.

Framing is counted piece by piece from the structural notes (stud size
and spacing, plates, opening columns and headers, joists, blocking).
"""

import csv
import hashlib
import math
import re
import sys
from pathlib import Path

import pymupdf

from embodied_carbon import ocr, piles, region
from embodied_carbon.assemblies import read_assemblies
from embodied_carbon.concrete import concrete_takeoff
from embodied_carbon.intake import find_sheet, floor_plans, index_sheets
from embodied_carbon.openings import opening_takeoff
from embodied_carbon.partitions import partition_takeoff
from embodied_carbon.roof import roof_takeoff
from embodied_carbon.specs import read_all as read_specs
from embodied_carbon.steel import STOCK_LENGTH_M, steel_takeoff
from embodied_carbon.walls import wall_takeoff

FACTORS_DIR = Path(__file__).resolve().parents[2] / "data/factors"
TYPICAL_CSV = Path(__file__).resolve().parents[2] / "data/assemblies/typical.csv"
LUMBER_DEPTH_MM = {4: 89, 6: 140, 8: 184, 10: 235, 12: 286}  # 2x? -> actual depth
SHEET_HEIGHT_M = 2.44  # 1220 x 2440 sheathing: blocking at horizontal edges

# Used only when the drawings don't give a value. Printed with the results.
DEFAULTS = {"spacing_mm": 400, "plates": 3, "column_plies": 4, "header_plies": 3}

# NOT ON DRAWINGS. Sizes the drawings leave to the supplier; printed with
# the results whenever they are used.
TRUSS_MEMBER_MM = 89  # 38x89 chords and webs (truss supplier designs the truss)
ZGIRT_KG_M = 0.83  # 18 ga (1.2 mm) Z, 25 + 38 + 25 mm developed width
CHANNEL_KG_M = 0.35  # 25 ga (0.45 mm) resilient channel, ~100 mm developed
CHANNEL_SPACING_MM = 600  # when the layer gives no spacing
IJOIST_FLANGE_MM2 = 2 * 38 * 63  # 38x63 flanges top and bottom
IJOIST_WEB_MM = 9.5  # OSB web


def typical_assembly(tag):
    """Code-typical build-up for a tag the drawings don't describe: the
    exact tag (F1, N1) if listed, else by its letter (W, R, F, P)."""
    with open(TYPICAL_CSV, newline="") as f:
        rows = list(csv.DictReader(f))
    key = tag if any(r["tag"] == tag for r in rows) else tag[0]
    rows = [r for r in rows if r["tag"] == key]
    if not rows:
        raise ValueError(f"no typical build-up for {tag}")
    return {
        "title": rows[0]["title"],
        "typical": True,
        "layers": [
            {"thickness_mm": float(r["thickness_mm"]), "material": r["material"]}
            for r in rows
        ],
    }


# First match wins. (keywords, material, which part of the layer is solid)
RULES = [
    (("TYPICAL VINYL SIDING",), "vinyl_siding", "surface"),
    (("TYPICAL ASPHALT SHINGLES",), "asphalt_shingles", "surface"),
    (("CLADDING PLACE HOLDER",), "fibre_cement_cladding", "surface"),
    (("LAP SIDING",), "fibre_cement_cladding", "surface"),
    (("METAL SIDING",), "steel_roofing", "surface"),
    (("ROOFING PLACEHOLDER",), "steel_roofing", "surface"),
    (("PLACE HOLDER", "PLACEHOLDER"), None, None),
    (("GRANULAR BASE",), "gravel_base", "full"),
    (("CONCRETE", "GRADE BEAM"), "concrete", None),  # counted in concrete.py
    (("METAL Z-GIRT",), "cold_formed_steel", "zgirt"),
    (("RESILIENT FURRING CHANNEL",), "cold_formed_steel", "channel"),
    (
        ("STRAPPING", "FURRING", "PRESSURE TREATED WOOD FRAMING"),
        "softwood_lumber",
        "strapping",
    ),
    (("WOOD DECKING",), "softwood_lumber", "full"),
    (("STUD FRAMING", "ROOF FRAMING", "ROOF TRUSS"), "softwood_lumber", "framing"),
    (("I-JOIST",), "i_joist", "joists"),
    (("PLYWOOD",), "softwood_plywood", "full"),
    (("NON-COMBUSTIBLE EXTERIOR SHEATHING",), "glass_mat_gypsum_sheathing", "full"),
    (("GYPSUM",), "gypsum_board_type_x", "full"),
    (("GLASS FIBRE BATT",), "fibreglass_batt", "cavity"),
    (("GLASS FIBRE LOOSE FILL",), "fibreglass_loose_fill", "cavity"),
    (("ACOUSTIC BATT",), "fibreglass_batt", "cavity"),
    (
        ("IN-FILL - SEMI-RIGID MINERAL FIBRE", "IN-FILL INSULATION"),
        "mineral_wool_batt",
        "cavity",
    ),
    (("MINERAL FIBRE",), "mineral_wool_board", "full"),
    (("RIGID INSULATION",), "xps_insulation", "full"),
]

# A003 leaves these as placeholders; we pick a product so the total is whole.
PICKED = ("fibre_cement_cladding", "steel_roofing")

# Layers whose product type A003 leaves open: what we count, said out loud.
LAYER_NOTES = {
    "METAL STUD": "A003 says metal studs; S101 says 38x140 wood studs: wood counted",
    "ACOUSTIC BATT": "batt type not named: glass fibre batt used",
    "IN-FILL INSULATION": "in-fill type not named: stone wool batt used",
    "NON-COMBUSTIBLE EXTERIOR SHEATHING": "product not named: glass-mat gypsum used",
    "CLADDING PLACE HOLDER": "PLACEHOLDER on drawings: fibre cement picked",
    "LAP SIDING": "lap siding, type not named: fibre cement picked",
    "ROOFING PLACEHOLDER": "PLACEHOLDER on drawings: steel roof (as CMHC 3D model)",
    "METAL SIDING": "steel sheet siding: steel roofing EPD used (closest product)",
    "(TYPE NOT NAMED)": "sheathing type not named: plywood used",
    "GRANULAR BASE": "density 2.0 t/m3 from the EPD declared unit",
}


def ask(key: str, question: str, default: str | float, unit: str | None = None) -> dict:
    """What to ask the builder for a value the drawings don't give. `key` is
    a stable id the web app can store the answer under."""
    return {"key": key, "question": question, "default": default, "unit": unit}


# The question that goes with each LAYER_NOTES pick (same keys).
LAYER_ASKS = {
    "ACOUSTIC BATT": ask("batt_insulation", "What type are the acoustic batts?", "glass fibre batt"),
    "IN-FILL INSULATION": ask("cavity_insulation", "What is the stud cavity insulation?", "stone wool batt"),
    "NON-COMBUSTIBLE EXTERIOR SHEATHING": ask(
        "sheathing", "What product is the non-combustible exterior sheathing?", "glass-mat gypsum"
    ),
    "CLADDING PLACE HOLDER": ask("cladding", "What is the exterior cladding?", "fibre cement"),
    "LAP SIDING": ask("cladding", "What is the lap siding made of?", "fibre cement"),
    "ROOFING PLACEHOLDER": ask("roofing", "What is the roofing?", "steel roofing"),
    "(TYPE NOT NAMED)": ask("sheathing", "What is the sheathing?", "plywood"),
}
# Developed width (mm) of the rails, for kg/m from a thickness on the drawings
RAIL_WIDTH_MM = {"zgirt": 88, "channel": 100}
NAMES = {
    "vinyl_siding": "vinyl siding",
    "fibre_cement_cladding": "fibre cement",
    "asphalt_shingles": "asphalt shingles",
    "steel_roofing": "steel roofing",
    "mineral_wool_batt": "mineral wool batt",
    "fibreglass_batt": "glass fibre batt",
}


def read_product(text, part, reads):
    """(material, note) when the drawings name the product that this
    layer leaves open, else None. reads: specs.read_all()."""
    if not reads:
        return None
    placeholder = "PLACE HOLDER" in text or "PLACEHOLDER" in text
    if placeholder and "CLADDING" in text:
        found = reads["finishes"]["cladding"]
    elif placeholder and "ROOFING" in text:
        found = reads["finishes"]["roofing"]
    elif part == "cavity" and ("IN-FILL INSULATION" in text or "ACOUSTIC BATT" in text):
        found = reads["batt"]
        if found:
            return found[0], (
                f"batt type from the insulation legend (page {found[1]}): "
                f"{NAMES[found[0]]}"
            )
        return None
    else:
        return None
    if not found:
        return None
    return found[0], (
        f"A003 leaves a placeholder; the drawings name {NAMES[found[0]]} "
        f"(page {found[1]})"
    )


def rigid_insulation(text: str, assembly: dict, reads: dict | None) -> tuple[str, str, str | None, dict | None]:
    """(material, note, status or None, ask or None) for a rigid insulation
    layer. The type is read where the drawings give it: in the layer name,
    or as a requirement in the build-up's own row plus the insulation legend."""
    if "POLYSTYRENE" in text or "XPS" in text:
        return "xps_insulation", "", None, None
    drawn = (reads or {}).get("below_grade")
    if "BELOW GRADE" in text and drawn:
        material, name, page, label = drawn
        return (
            material,
            f'detail label "{label}" (page {page}) points at the hatch that the insulation '
            f'legend on that sheet names "{name}"',
            "inferred",
            None,
        )
    if "BELOW GRADE" in text:
        return (
            "xps_insulation",
            "type not named in the drawing text, and no detail hatch matched an insulation legend: XPS assumed",
            None,
            ask("below_grade_insulation", "What is the below-grade rigid insulation?", "XPS"),
        )
    required = re.search(r"RIGID INSULATION TO BE NON[- ]COMBUSTIBLE", assembly.get("notes", "")) or re.search(
        r"NON[- ]COMBUSTIBLE RIGID INSULATION", text
    )
    legend = (reads or {}).get("rigid_board")
    if required and legend:
        where = f" (page {assembly['page']})" if assembly.get("page") else ""
        return (
            "mineral_wool_board",
            f'build-up says "{required.group(0)}"{where}; the insulation legend names '
            f'"{legend[1]}" (page {legend[0]}), its only non-combustible board: mineral wool board counted',
            "inferred",
            None,
        )
    if required:
        return (
            "mineral_wool_board",
            f'build-up says "{required.group(0)}"; product not named: mineral wool board assumed',
            None,
            ask("rigid_insulation", "What is the non-combustible rigid insulation?", "mineral wool board"),
        )
    return (
        "xps_insulation",
        "type not named: XPS assumed",
        None,
        ask("rigid_insulation", "What is the rigid insulation?", "XPS"),
    )


def load_factors(folder=FACTORS_DIR):
    factors = {}
    for name in ("materials.csv", "steel.csv"):
        with open(folder / name, newline="") as f:
            factors.update({row["material"]: row for row in csv.DictReader(f)})
        if local := region.overlay(folder / name):  # the region's own EPD wins, row by row
            factors.update({row["material"]: row for row in region.rows(local)})
    return factors


def kg_per_m3(factor):
    return float(factor["gwp_kgco2e"]) / float(factor["declared_volume_m3"])


def line_carbon(line, factor):
    """kgCO2e for one line, in the factor's own declared unit."""
    if line["unit"] == "kg" and factor.get("gwp_kgco2e_per_tonne"):
        return line["qty"] / 1000 * float(factor["gwp_kgco2e_per_tonne"])
    if line["unit"] == "kg":
        return line["qty"] * float(factor["gwp_kgco2e"])
    if line["unit"] in ("m", "m2"):
        return line["qty"] * float(factor["gwp_kgco2e"])
    return line["qty"] * kg_per_m3(factor)


def classify(layer_text):
    for keywords, material, part in RULES:
        if any(k in layer_text for k in keywords):
            return material, part
    return None, None


# Material keys the API may pick, with the part of the layer that is solid.
KEY_PART = {}
for _, _material, _part in RULES:
    if _material and _material != "concrete":
        KEY_PART.setdefault(_material, _part)


# Thin layers deliberately left out (membranes, finishes: under 1% of the total)
LEFT_OUT = (
    "MEMBRANE",
    "BARRIER",
    "AIR SPACE",
    "FINISH",
    "UNDERLAY",
    "DAMP",
    "PARGING",
    "DRAINAGE",
    "SHIM",
    "SLEEPER",
    "SOFFIT",
    "PLACE",
)


def unmatched_layers(assemblies):
    """Layer descriptions our keyword rules can't name a material for (other
    than the thin layers we leave out on purpose)."""
    return sorted(
        {
            layer["material"]
            for a in assemblies.values()
            for layer in a["layers"]
            if classify(layer["material"].upper())[0] is None
            and not any(w in layer["material"].upper() for w in LEFT_OUT)
        }
    )


# Gaps Claude can fill: it reads build-ups, layer names and the floor area
AI_STEPS = {"assemblies": "no assembly schedule read"}


def ai_needed(assemblies, gaps, walls):
    """Why the hybrid engine should ask Claude ([] = the rules read it all)."""
    why = [AI_STEPS[g["step"]] for g in gaps if g["step"] in AI_STEPS]
    unmatched = unmatched_layers(assemblies)
    if unmatched:
        why.append(f"{len(unmatched)} layer names not recognised")
    if not walls:
        why.append("plans not measured")
    return why


def use_api(pdf_path, assemblies, gaps, notes):
    """engine=api: Claude fills build-ups and material names the rules
    can't read. Returns its answer (with token usage), or None."""
    from embodied_carbon import api

    def gap(reason):
        gaps.append(
            {
                "step": "api",
                "lost": "API reading of schedules",
                "reason": reason,
                "action": "rules engine used",
            }
        )

    if not api.available():
        gap("no ANTHROPIC_API_KEY on the engine")
        return None
    unmatched = unmatched_layers(assemblies)
    digest = hashlib.sha256(Path(pdf_path).read_bytes()).hexdigest()
    try:
        ai = api.read_set(
            pdf_path,
            index_sheets(pdf_path),
            unmatched,
            [*sorted(KEY_PART), "none"],
            digest,
        )
    except Exception as e:  # noqa: BLE001 - any API failure falls back to rules
        gap(f"{type(e).__name__}: {e}")
        return None
    keys = {k["text"]: k["key"] for k in ai["layer_keys"]}
    for a in assemblies.values():
        for layer in a["layers"]:
            if keys.get(layer["material"]) in KEY_PART:
                layer["api_key"] = keys[layer["material"]]
    for a in ai["assemblies"]:
        tag = a["tag"].strip().upper()
        if not tag or tag in assemblies or not a["layers"]:
            continue
        # keep only what is really printed on the page the model names
        # (None = scanned page with no text to check: kept, and said so)
        layers = [
            layer
            for layer in a["layers"]
            if api.on_page(pdf_path, a["page"], layer["material"]) is not False
        ]
        dropped = len(a["layers"]) - len(layers)
        checked = api.on_page(pdf_path, a["page"], tag)
        if checked is False:
            layers, dropped = [], len(a["layers"])
        if dropped:
            gaps.append(
                {
                    "step": "api",
                    "lost": f"{dropped} layer(s) of build-up {tag}",
                    "reason": f"API answer not found on page {a['page']}",
                    "action": "left out, not guessed",
                }
            )
        if not layers:
            continue
        assemblies[tag] = {
            "title": a["title"],
            "api_page": a["page"],
            "layers": [
                {
                    "thickness_mm": layer["thickness_mm"],
                    "material": layer["material"],
                    "api_key": layer["key"],
                }
                for layer in layers
            ],
        }
        how = "checked against the page text" if checked else "read from the picture"
        notes.append(f"Build-up {tag} read by API from page {a['page']}, {how}")
    return ai


def find(pattern, text, source, notes, default):
    """First regex match as ints; records where each value came from."""
    match = re.search(pattern, text)
    if match:
        notes.append(f"{source}: {' '.join(match.group(0).split())}")
        return tuple(int(g) for g in match.groups())
    notes.append(f"NOT ON DRAWINGS, default used: {default}")
    return default


def framing_rules(doc, pdf_path, notes):
    """Wall, roof and floor framing read from S101 notes, S103 details and
    the framing plans."""
    s101 = doc[find_sheet(pdf_path, "TYPICAL NOTES", "S")[0]].get_text()
    details = " ".join(
        page.get_text() for page in doc if "WALL DOUBLE TOP PLATE" in page.get_text()
    )
    framing_sheets = [
        (s["sheet_no"], " ".join(doc[s["page"] - 1].get_text().split()))
        for s in index_sheets(pdf_path)
        if s["sheet_no"].startswith("S") and ("FRAMING PLANS" in s["title"] or "STRUCTURAL PLANS" in s["title"])
    ]
    plans = " ".join(text for _, text in framing_sheets)

    def sheet_of(words: str) -> str:
        return next((no for no, text in framing_sheets if words in text), "S301")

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
    # the words each framing row's note quotes
    said = {"wall": "; ".join(notes[-4:]) + ": pieces counted over the measured wall lengths and openings"}

    joists = None  # sawn roof joists, when the framing plan names them
    for size, sp in re.findall(r"\b2x(\d+)\s*@\s*(\d+)\s*mm", plans):
        if int(size) >= 8:
            joists = (LUMBER_DEPTH_MM[int(size)], int(sp))
            notes.append(f"S301: 2x{size} @ {sp}mm O/C (roof joists)")
            said["joists"] = f'S301 "2x{size} @ {sp}mm O/C": joists counted down each measured roof face'
            break
    truss = re.search(r"WOOD TRUSS\w*\s*@\s*(\d+)\s*mm", plans)
    if truss:
        notes.append(f"S301: {truss.group(0)} (roof trusses)")
        notes.append(
            f"NOT ON DRAWINGS: truss members 38x{TRUSS_MEMBER_MM}, Fink layout "
            "(truss supplier designs them)"
        )
        said["truss"] = f'S301 "{truss.group(0)}"'
    # "356mm DP. TJI @ 490mm O/C", or a joist schedule row "2J1 302 I-JOIST @406 oc"
    tji = re.search(r"(\d+)\s*mm\s*DP\.?\s*TJI\s*@\s*(\d+)\s*mm", plans) or re.search(
        r"\b(\d{3})\s*I-JOISTS?\s*@\s*(\d{3})\b", plans
    )
    if tji:
        notes.append(f"{sheet_of(tji.group(0))}: {tji.group(0)} (floor joists)")
        said["tji"] = f'{sheet_of(tji.group(0))} "{tji.group(0)}"'
    return {
        "said": said,
        "stud_depth": depth,
        "stud_spacing": spacing,
        "columns": columns,
        "header_plies": header_plies,
        "header_depth": header_depth,
        "plates": plates,
        "sheathing_blocking": blocking,
        "joists": joists,
        "truss_spacing": int(truss.group(1)) if truss else None,
        "tji": (int(tji.group(1)), int(tji.group(2))) if tji else None,
    }


FRAMING_LAYER = re.compile(r"(STUD|ROOF) FRAMING 38X(\d+) @ (\d+)MM")


def framing_from_build_ups(assemblies, notes):
    """Framing sizes when there are no structural notes: stud and roof
    joist size and spacing from the build-up notes if they give them
    (e.g. "2"x6" @ 16" O.C."), the rest typical (NOT ON DRAWINGS)."""
    f = dict(NO_FRAMING)
    read = []
    for tag, assembly in sorted(assemblies.items()):
        for layer in assembly["layers"]:
            m = FRAMING_LAYER.search(layer["material"].upper())
            if not m:
                continue
            depth, spacing = int(m.group(2)), int(m.group(3))
            page = assembly.get("ocr_page")
            where = f" (page {page})" if page else ""
            if m.group(1) == "STUD" and tag.startswith("W"):
                f["stud_depth"], f["stud_spacing"] = depth, spacing
                read.append(f"studs 38x{depth} @ {spacing}{where}")
            elif m.group(1) == "ROOF" and tag.startswith("R") and not f["joists"]:
                f["joists"] = (depth, spacing)
                read.append(f"roof joists 38x{depth} @ {spacing}{where}")
    if read:
        notes.append(
            "framing from the build-up notes: " + ", ".join(read)
            + "; plates, headers and columns typical (NOT ON DRAWINGS)"
        )
    else:
        notes.append(
            f"NOT ON DRAWINGS: framing, 38x140 studs @ {DEFAULTS['spacing_mm']} used"
        )
    f["said"] = {"wall": notes[-1]}
    return f


def wall_framing(walls, openings, f):
    """Lumber in the exterior walls: [(piece, count, total length m, depth mm)]."""
    spacing = f["stud_spacing"] / 1000
    pieces = {
        "studs": [0, 0.0, f["stud_depth"]],
        "plates": [0, 0.0, f["stud_depth"]],
        "opening columns": [0, 0.0, f["stud_depth"]],
        "opening headers": [0, 0.0, f["header_depth"]],
        "cripples above/below": [0, 0.0, f["stud_depth"]],
        "sheathing blocking": [0, 0.0, f["stud_depth"]],
        "studs above eaves": [0, 0.0, f["stud_depth"]],
    }

    def add(name, count, length):
        pieces[name][0] += count
        pieces[name][1] += count * length

    studs = []  # stud length in each storey
    for storey in walls["storeys"]:
        stud = max(storey["height_m"] - f["plates"] * 0.038, 0.0)
        studs.append(stud)
        if not stud:
            continue  # storey sits inside the roof: only its wall ends count
        n = sum(math.ceil(length / spacing) + 1 for length in storey["wall_lengths_m"])
        add("studs", n, stud)
        add("plates", f["plates"], storey["perimeter_m"])
        if f["sheathing_blocking"] and storey["height_m"] > SHEET_HEIGHT_M:
            add("sheathing blocking", 1, storey["perimeter_m"])
    # Triangle and high walls above the eaves: total stud length = area / spacing.
    n = math.ceil(walls["above_eaves_run_m"] / spacing)
    pieces["studs above eaves"] = [
        n,
        walls["above_eaves_m2"] / spacing,
        f["stud_depth"],
    ]

    for o in openings:
        width, height, n = o["width_mm"] / 1000, o["height_mm"] / 1000, o["count"]
        stud = studs[o["storey"]] or max(studs)
        replaced = math.floor(width / spacing)  # studs that fall inside the opening
        add("opening columns", n * 2 * f["columns"], stud)
        add("opening headers", n * f["header_plies"], width + 2 * f["columns"] * 0.038)
        add(
            "cripples above/below",
            n * replaced,
            max(stud - height - f["header_depth"] / 1000, 0),
        )
        add("studs", -n * replaced, stud)
    return [(name, *values) for name, values in pieces.items() if values[0]]


def roof_framing(faces, depth, spacing_mm):
    """Joists run down the slope of each face; blocked at both ends."""
    joists = blocking = 0
    joist_m = blocking_m = 0.0
    for face in faces:
        n = math.ceil(face["length_m"] / (spacing_mm / 1000)) + 1
        joists += n
        joist_m += n * face["area_m2"] / face["length_m"]  # sloped run
        blocking += 2
        blocking_m += 2 * face["length_m"]
    return [
        ("joists", joists, joist_m, depth),
        ("blocking at bearing walls", blocking, blocking_m, depth),
    ]


def truss_framing(faces, spacing_mm, tags):
    """Fink trusses, one half-truss per roof face.

    Each face is half of a gable truss: top chord along the slope, bottom
    chord across the run, and two webs (from the bottom chord third point
    to the top chord midpoint and to the peak). A roof type with a single
    face is a mono-pitch truss and also gets a vertical at the high end.
    """
    count = 0
    chords = webs = 0.0
    for face in faces:
        run, rise = face["run_m"], face["rise_m"]
        n = math.ceil(face["length_m"] / (spacing_mm / 1000)) + 1
        count += n
        chords += n * (face["area_m2"] / face["length_m"] + run)
        web = math.hypot(run / 6, rise / 2) + math.hypot(run / 3, rise)
        if sum(t == face["tag"] for t in tags) == 1:
            web += rise
        webs += n * web
    return [
        ("truss chords", count, chords, TRUSS_MEMBER_MM),
        ("truss webs", count, webs, TRUSS_MEMBER_MM),
    ]


def ijoist_m3_per_m(depth_mm):
    return (IJOIST_FLANGE_MM2 + IJOIST_WEB_MM * (depth_mm - 126)) / 1e6


def pieces_m3(pieces):
    return sum(length * 0.038 * depth / 1000 for _, _, length, depth in pieces)


def spacing_in(text, default):
    match = re.search(r"@\s*(\d+)\s*MM", text)
    return (
        (int(match.group(1)), "")
        if match
        else (default, f"spacing NOT ON DRAWINGS: {default} mm used")
    )


def assembly_lines(tag, assembly, area_m2, frame, ceiling_m2=None, reads=None):
    """One line per layer: material, quantity and its unit.

    frame: {"m3": solid framing volume, "depth": framing depth mm,
    "joist_spacing": I-joist spacing mm}. ceiling_m2: plan area used for
    the layers under a roof truss (they sit on the flat ceiling).
    reads: product names and rail sizes found in the drawing notes.
    """
    lines = []
    below_truss = False
    for layer in assembly["layers"]:
        text = layer["material"].upper()
        material, part = classify(text)
        by_api = []
        if material is None and layer.get("api_key") in KEY_PART:
            material, part = layer["api_key"], KEY_PART[layer["api_key"]]
            by_api.append("material matched by API")
        if assembly.get("api_page"):
            by_api.insert(0, f"read by API from page {assembly['api_page']}")
        area = ceiling_m2 if below_truss and ceiling_m2 else area_m2
        if "ROOF TRUSS" in text:
            below_truss = True
        if material == "concrete":
            continue
        key = next((k for k in LAYER_NOTES if k in text), None)
        note, question = LAYER_NOTES.get(key, ""), LAYER_ASKS.get(key)
        said = None  # a status the reading itself sets (else status() decides)
        named = read_product(text, part, reads)
        if named and not assembly.get("typical"):
            material, note = named
            part, question = KEY_PART[material], None
        elif material == "xps_insulation" and not assembly.get("typical"):
            material, note, said, question = rigid_insulation(text, assembly, reads)
        if assembly.get("typical"):
            question = ask("build_up", f"What is the build-up of {tag}?", "typical code build-up")
        open_ = (reads or {}).get("left_open", {}).get("cladding")
        if key == "CLADDING PLACE HOLDER" and question and open_:
            note += f'; also "{open_[1]}" (page {open_[0]})'
        if assembly.get("ocr_page"):
            note = f"read from drawn notes (OCR), page {assembly['ocr_page']}" + (
                f"; {note}" if note else ""
            )
        if assembly.get("typical"):
            note = "NOT ON DRAWINGS: typical code build-up" + (
                f"; {note}" if note else ""
            )
        if by_api:
            note = "; ".join(by_api + ([note] if note else []))
        thickness = layer["thickness_mm"]
        if part in ("framing", "joists"):
            thickness = thickness or frame["depth"]
        if material is None or not thickness:
            lines.append(
                {"assembly": tag, "layer": layer["material"], "material": None}
            )
            continue
        layer_m3 = area * thickness / 1000
        unit, qty = "m3", None
        # how the quantity was worked out; {area} is filled in per floor
        basis = f"{{area:.0f}} m2 x {thickness:.0f} mm"
        if part == "framing":
            volume = frame["m3"]
            basis = (
                f"timber only: studs and plates in {{area:.0f}} m2 of "
                f"{thickness:.0f} mm framing"
            )
            note = "; ".join(n for n in (note, frame.get("note")) if n)
            question = question or frame.get("ask")
        elif part == "joists":
            spacing = frame["joist_spacing"]
            unit, qty = "m", area / (spacing / 1000)
            volume = qty * ijoist_m3_per_m(thickness)
            basis = f"joists @ {spacing:.0f} mm under {{area:.0f}} m2 of floor"
            note = "; ".join(n for n in (note, frame.get("joist_note")) if n)
            question = question or frame.get("joist_ask")
        elif part == "surface":
            unit, qty = "m2", area
            volume = layer_m3
            basis = "{area:.0f} m2"
        elif part in ("zgirt", "channel"):
            per_m = ZGIRT_KG_M if part == "zgirt" else CHANNEL_KG_M
            name = "metal Z-girts" if part == "zgirt" else "resilient furring channels"
            size = f"gauge NOT ON DRAWINGS: {per_m} kg/m used"
            question = ask(
                "z_girt" if part == "zgirt" else "furring_channel",
                f"What gauge (or kg per metre) are the {name}?", per_m, "kg/m",
            )
            read = (reads or {}).get(part)
            if read:
                per_m = round(read[0] * RAIL_WIDTH_MM[part] * 7850 / 1e6, 2)
                size, question = f"{read[0]} mm steel (page {read[1]}): {per_m} kg/m", None
            spacing, note = spacing_in(text, CHANNEL_SPACING_MM)
            unit, qty = "kg", area / (spacing / 1000) * per_m
            volume = qty / 7850
            note = size + (f"; {note}" if note else "")
            basis = f"{{area:.0f}} m2, rails @ {spacing:.0f} mm x {per_m} kg/m"
        elif part == "strapping":
            width = 38
            spacing, extra = spacing_in(text, DEFAULTS["spacing_mm"])
            spec = (reads or {}).get("strapping")
            furring = "FURRING" in text or "STRAPPING" in text
            if extra and spec and furring:  # the layer gives no spacing; the carpentry spec does
                width, spacing, page, words = spec
                extra = f'"{words}" (page {page}): {width} mm strips @ {spacing} mm'
            elif extra:
                question = ask(
                    "furring_spacing_mm" if furring else "framing_spacing_mm",
                    f"What is the spacing of the {'wood furring' if furring else 'wood framing in this layer'}?",
                    DEFAULTS["spacing_mm"], "mm",
                )
            note = "; ".join(n for n in (note, extra) if n)
            volume = layer_m3 * width / spacing
            basis = f"{width} mm strips @ {spacing:.0f} mm over {{area:.0f}} m2"
        elif part == "cavity" or "CAVITY" in text:
            # Insulation fills what the framing beside it doesn't.
            share = min(1.0, thickness / frame["depth"]) if frame["depth"] else 1.0
            volume = layer_m3 - frame.get("cavity_m3", frame["m3"]) * share
            basis = f"{{area:.0f}} m2 x {thickness:.0f} mm, less the studs"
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
                "unit": unit,
                "qty": volume if qty is None else qty,
                "note": note,
                "part": part,
                "api_page": assembly.get("api_page"),
                "basis": basis,
                "area_m2": area,
            }
            | ({"status": said} if said else {})
            | ({"ask": question} if question else {})
        )
    return lines


WINDOW_FACTORS = {
    "FIXED": "pvc_window_fixed",
    "CASEMENT": "pvc_window_casement",
    "AWNING": "pvc_window_awning",
    "SLIDING": "pvc_window_sliding",
}
GLASS_KG_M2 = 7.5  # one 3 mm pane, for the third pane of triple glazing


def opening_lines(openings, reads=None):
    """Windows and exterior doors from the A004 schedule and legends.
    reads: frame and door material found in the drawing notes."""
    reads = reads or {}
    frame, door = reads.get("window_frame"), reads.get("exterior_door")
    lines = []
    for o in openings["lines"]:
        if o["kind"] == "window":
            style = openings["window_styles"].get(o["type"], "")
            material = WINDOW_FACTORS.get(style)
            glazed = True
        else:
            desc = openings["door_types"].get(o["type"], "")
            style = "SLIDING" if "SLIDING" in desc else desc
            material = WINDOW_FACTORS["SLIDING"] if "SLIDING" in desc else "steel_door"
            glazed = "SLIDING" in desc
        name = f"{o['tag']} {o['type']} {style}".strip()
        base = {"assembly": "OPEN", "thickness_mm": 0, "solid": 1.0, "volume_m3": 0.0}
        if material is None:
            lines.append({"assembly": "OPEN", "layer": name, "material": None})
            continue
        question = None
        if glazed and frame:
            note = f"PVC frame (page {frame[1]})"
        elif glazed:
            note = "frame material NOT ON DRAWINGS: PVC assumed"
            question = ask("window_frame", "What are the window frames made of?", "PVC")
        elif door:
            note = f"insulated steel door (page {door[1]})"
        else:
            core = reads.get("door_core")  # the core is often written, the skin not
            note = (f'"{core[1]}" (page {core[0]}); ' if core else "") + (
                "door material NOT ON DRAWINGS: steel assumed"
            )
            question = ask("exterior_door", "What are the exterior doors made of?", "insulated steel")
        lines.append(
            base
            | {
                "layer": f"{name} x{o['count']}",
                "material": material,
                "unit": "m2",
                "qty": o["area_m2"],
                "note": note,
            }
            | ({"ask": question} if question else {})
        )
        if glazed and openings["glazing"] == "TRIPLE":
            lines.append(
                base
                | {
                    "layer": f"{o['tag']} third pane (A004: ALL GLAZING SHOWN AS TRIPLE)",
                    "material": "flat_glass",
                    "unit": "kg",
                    "qty": o["area_m2"] * GLASS_KG_M2,
                    "note": "pane thickness NOT ON DRAWINGS: 3 mm pane over whole window area assumed",
                    "ask": ask("glass_pane_mm", "How thick is each pane of the glazing?", 3, "mm"),
                }
            )
    return lines


def floor_type(doc, pdf_path, assemblies):
    """Upper floor assembly: the F tag (not F1) used most on the sections."""
    words = [
        w[4]
        for sheet in index_sheets(pdf_path)
        if sheet["sheet_no"].startswith("A") and sheet["title"] == "SECTIONS"
        for w in doc[sheet["page"] - 1].get_text("words")
    ]
    tags = [t for t in assemblies if re.fullmatch(r"F\d+", t) and t != "F1"]
    return max(tags, key=words.count) if tags else None


def sheet_refs(pdf_path):
    """{what: "A101, A102"}: the sheets each kind of quantity is read from."""
    sheets = index_sheets(pdf_path)
    plans = {index for index, _, _ in floor_plans(pdf_path)}

    def nos(discipline, *titles, pages=()):
        found = [
            s["sheet_no"]
            for s in sheets
            if s["sheet_no"].startswith(discipline)
            and (s["title"].startswith(titles) if titles else s["page"] - 1 in pages)
        ]
        return ", ".join(found)

    return {
        "assembly": nos("A", "ASSEMBLIES SCHEDULE"),
        "plans": nos("A", pages=plans),
        "heights": nos("A", "ELEVATIONS", "SECTIONS"),
        "roof": nos("A", "ROOF PLAN"),
        "openings": nos("A", "OPENINGS SCHEDULE"),
        "notes": nos("S", "TYPICAL NOTES", "TYPICAL DETAILS"),
        "framing": nos("S", "FRAMING PLANS"),
        "foundation": nos("S", "FOUNDATION PLAN", "TYPICAL FOUNDATION SECTIONS"),
        "specs": nos("S", "STRUCTURAL SPECIFICATIONS"),
    }


def row_sheets(assembly, part, refs):
    """Where a BoQ row's quantity comes from, as sheet numbers."""
    if assembly == "OPEN":
        keys = ["openings", "plans"]
    elif assembly.startswith(("W", "P")):
        keys = ["assembly", "plans", "heights"]
    elif assembly.startswith("R"):
        keys = ["assembly", "roof", "heights"]
    elif assembly == "F1":
        keys = ["assembly", "foundation"]
    elif assembly.startswith("F"):
        keys = ["assembly", "plans", "framing"]
    elif assembly.startswith("N"):
        keys = ["assembly", "plans", "foundation"]
    else:
        keys = []
    if part in INFERRED_PARTS:
        keys.append("framing" if assembly.startswith(("R", "F")) else "notes")
    return ", ".join(dict.fromkeys(n for k in keys for n in refs[k].split(", ") if n))


# Counted piece by piece from spacing and sizes in the notes, not measured
# directly as an area x thickness.
INFERRED_PARTS = ("framing", "joists", "strapping", "zgirt", "channel")

CATEGORIES = [  # (assembly tag prefix, category), first match wins
    ("OPEN", "Windows and doors"),
    ("W", "Exterior walls"),
    ("P", "Interior walls"),
    ("R", "Roof"),
    ("F1", "Slab insulation and base"),
    ("N", "Foundation insulation"),
    ("F", "Upper floors"),
]
ASSUMED = ("NOT ON DRAWINGS", "assumed", "picked", "not named", "PLACEHOLDER", "used")


def status(note, part=None):
    """The one status rule, for every row of the bill:

    measured: the quantity is measured on the drawings (an area, length or
        count taken off a sheet) and the material or size is written on them.
    inferred: computed by a stated rule from values written on the drawings
        (pieces from a size and spacing, bars from a bar mark, a product from
        a requirement plus a legend); the note names the rule and the values.
    assumed: a value that is not on the drawings was used; the note says
        which value and that it is not on the drawings, and the row carries
        `ask` (the question to put to the builder).

    A row whose reader sets its own status (line["status"]) keeps it; all
    others are decided here from the note and the kind of layer."""
    if any(a in note for a in ASSUMED):
        return "assumed"
    if "by API" in note:
        return "inferred"
    return "inferred" if part in INFERRED_PARTS else "measured"


def boq_rows(lines, factors, concrete, steel, refs):
    """Bill of quantities: one row per material line, with carbon, the
    factor's source, the sheets it was read from, and whether the quantity
    is measured, inferred or assumed."""

    def source(f):
        return f"{f['source']}, {f['epd_id']}, valid to {f['valid_until']}"

    rows = []
    for line in lines:
        if not line["material"]:
            continue
        category = next(c for p, c in CATEGORIES if line["assembly"].startswith(p))
        note = line.get("note", "")
        rows.append(
            {
                "category": category,
                "assembly": line["assembly"],
                "item": line["layer"],
                "qty": line["qty"],
                "unit": line["unit"],
                "material": line["material"],
                "kgco2e": line["kgco2e"],
                "status": line.get("status") or status(note, line.get("part")),
                "sheets": row_sheets(line["assembly"], line.get("part"), refs),
                "note": note,
                "factor": source(factors[line["material"]]),
                "factor_key": line["material"],
                "pages": sorted({*([line["api_page"]] if line.get("api_page") else []), *cited(note)}),
                "basis": line.get("basis"),
                "area_m2": line.get("area_m2"),
            }
            | ({"ask": line["ask"]} if line.get("ask") else {})
        )
    for c in concrete["lines"] if concrete else []:
        mix = c["factor"]
        rows.append(
            {
                "category": "Concrete",
                "assembly": "S201",
                "item": c["element"],
                "qty": c["volume_m3"],
                "unit": "m3",
                "material": "concrete",
                "kgco2e": c["kgco2e"],
                "status": c.get("status", "measured"),
                "pages": concrete.get("pages", []),
                "sheets": ", ".join(
                    n for n in (refs["foundation"], refs["notes"].split(", ")[0]) if n
                )
                or refs["plans"].split(", ")[0],
                "note": c.get(
                    "note",
                    f"{c['plan_area_m2']:.1f} m2 x {c['depth_m'] * 1000:.0f} mm; mix from the concrete "
                    f"mix table: {c['mix']['strength_mpa']} MPa, exposure {c['mix']['exposure'] or 'not given'}",
                ),
                "factor": f"{mix['source']}, {mix['epd_id']}, valid to {mix['valid_until']}",
                "factor_key": mix["mix"],
            }
            | ({"ask": c["ask"]} if c.get("ask") else {})
        )
    if steel and "rebar" in steel["totals"]:
        laps = steel.get("rebar_lap_kg", 0.0)
        rows.append(steel_row(steel, refs, "Rebar", "reinforcing bars", "rebar",
                              steel["totals"]["rebar"] - laps, "inferred",
                              "bars as marked: " + steel.get("rebar_said", "")))
        if laps:
            stock = ask("rebar_stock_length_m", "What length do the reinforcing bars come in?",
                        STOCK_LENGTH_M, "m")
            rows.append(steel_row(steel, refs, "Rebar", "reinforcing bar lap splices", "rebar", laps, "assumed",
                                  f"bar stock length NOT ON DRAWINGS: {STOCK_LENGTH_M:g} m bars assumed, "
                                  "lapped as the S101 lap splice table") | {"ask": stock})
    left = (steel or {}).get("pile_left_open")
    for line in steel["piles"] if steel else []:
        t = line.get("type")
        if t:
            item = f"pile shafts + helices, {t['id']} ({t['label']}, {t['count']} piles)"
            pile_status, note = piles.status_of(t), piles.describe(t)
            if t["from"].get("od_mm") == "drawings":
                note += "; the pipe is the minimum the drawings set for every pile, whatever its load"
            if pile_status == "assumed" and left:
                note += f'; left to the pile supplier: "{left[1]}" (page {left[0]})'
        else:
            item = "pile cap plates + studs"
            pile_status, note = pile_row("steel_plate", None)
            note += "".join(f" ({n})" for n in steel["notes"] if n.startswith("S401: cap plate"))
        row = steel_row(steel, refs, "Screw piles", item, line["material"], line["kg"], pile_status, note)
        if t:
            row["pile_type"] = t["id"]
            question = piles.ask_of(t)
            if question:
                row["ask"] = question
        rows.append(row)
    return rows


def cited(note: str) -> list[int]:
    """1-based pages a note quotes, so the row lists them as sources."""
    return sorted({int(n) for n in re.findall(r"\bpage (\d+)", note)})


def steel_row(steel, refs, category, item, material, kg, status, note):
    factor = steel["factors"][material]
    return {
        "pages": cited(note),
        "category": category,
        "assembly": "S201/S401",
        "item": item,
        "qty": kg,
        "unit": "kg",
        "material": material,
        "kgco2e": kg / 1000 * float(factor["gwp_kgco2e_per_tonne"]),
        "status": status,
        "sheets": ", ".join(n for n in (refs["foundation"], refs["notes"], refs["specs"]) if n),
        "note": note,
        "factor": f"{factor['source']}, {factor['epd_id']}, valid to {factor['valid_until']}",
        "factor_key": material,
    }


def pile_row(material, pile):
    """(status, note) for a screw pile row. Cap plates and studs are
    sized on S401; shafts need the length and helix, which the pile
    supplier usually designs and the drawings then leave out."""
    if material == "steel_plate":
        return "inferred", "one cap plate with its studs per pile marked on the foundation plan, sized on the foundation sections"
    if not pile:
        return "assumed", "pile length and helix NOT ON DRAWINGS"

    def said(what, value, unit, page):
        if page == "given":
            return f"{what} {value:g} {unit} (entered)"
        if page:
            return f"{what} {value:g} {unit} (page {page})"
        return f"{what} {value:g} {unit} NOT ON DRAWINGS"

    parts = [
        said("length", pile["length_m"], "m", pile["length_page"]),
        said("helix", pile["helix_mm"], "mm", pile["helix_page"]),
    ]
    missing = pile["length_page"] is None or pile["helix_page"] is None
    return ("assumed" if missing else "inferred"), "; ".join(parts)


def write_boq(rows, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        for row in rows:
            writer.writerow(
                row | {"qty": round(row["qty"], 3), "kgco2e": round(row["kgco2e"], 1)}
            )


# What is lost when a step can't run, for the gap report.
LOST = {
    "assemblies": "wall, roof and floor layers (no assembly table to read them from)",
    "walls": "exterior walls, interior walls, upper floors and floor area",
    "roof": "roof",
    "concrete": "foundation concrete",
    "steel": "rebar and screw piles",
    "framing": "framing sizes (defaults used, marked NOT ON DRAWINGS)",
    "openings": "windows and doors",
    "partitions": "interior walls",
    "floor": "upper floor assembly",
    "specs": "product names in the notes (defaults kept, marked assumed)",
}
# What happens instead when a step can't run (default: left out).
ACTIONS = {
    "assemblies": "typical code build-ups used for every assembly (assumed)",
    "framing": "typical sizes used (assumed)",
    "concrete": "estimated from the floor outline: typical slab and frost wall (assumed)",
    "floor": "typical I-joist floor used (assumed)",
}
NO_FRAMING = {
    "stud_depth": 140,
    "stud_spacing": DEFAULTS["spacing_mm"],
    "columns": DEFAULTS["column_plies"],
    "header_plies": DEFAULTS["header_plies"],
    "header_depth": 235,
    "plates": DEFAULTS["plates"],
    "sheathing_blocking": False,
    "joists": None,
    "truss_spacing": None,
    "tji": None,
}


TYPICAL_SLAB_M = 0.100  # NBC 9.16.4.3: 75 mm minimum; 100 mm is usual
FROST_WALL_M = (0.200, 1.2)  # thickness, height below grade (NBC 9.12.2 frost)
FOOTING_M = (0.500, 0.150)  # width, depth (NBC 9.15.3 minimums, rounded up)


def foundation_sizes(pdf_path):
    """Strip footing, foundation wall and slab sizes written in the
    structural notes (e.g. "190 CMU FOUNDATION WALL ... 200 x 600 STRIP
    FOOTING ... FOUND AT MIN. 1200mm DEPTH ... 102mm 25 MPa CONCRETE SLAB"),
    with the page they are on. Missing ones are left out."""
    found = {}
    doc = pymupdf.open(pdf_path)
    inch = 0.0254
    for sheet in index_sheets(pdf_path):
        structural = sheet["sheet_no"].startswith("S")
        section = "SECTION" in sheet["title"]
        if not (structural or section or sheet["title"].startswith(("FOUNDATION", "SPECIFICATION"))):
            continue
        # sections often carry the footing notes, drawn as lines (OCR)
        text = " ".join(ocr.page_text(pdf_path, sheet["page"] - 1).upper().split())
        page = sheet["page"]
        # Imperial notes (e.g. Toronto: 4"x16" CONCRETE FOOTING, 8" CONCRETE
        # BLOCK FOUNDATION WALL, 3" CONCRETE BASE).
        m = re.search(r"(\d{1,2})\"\s*X\s*(\d{1,2})\"\s*(?:CONCRETE |CONC\.? )?(?:STRIP )?FOOTING", text)
        if m and "footing" not in found:
            a, b = sorted(int(v) * inch for v in m.groups())
            found["footing"] = ((b, a), page)
        m = re.search(r"(\d{1,2})\"\s*(CONCRETE BLOCK|CMU|CONCRETE|CONC\.?) FOUNDATION WALL", text)
        if m and "wall" not in found:
            kind = "CMU" if m.group(2) in ("CONCRETE BLOCK", "CMU") else "CONCRETE"
            found["wall"] = ((int(m.group(1)) * inch, kind), page)
        m = re.search(r"FOOTINGS SHALL BE .{0,60}?\((\d{3,4})\s*MM\) BELOW (?:FINISHED )?GRADE", text)
        if m and "depth" not in found:
            found["depth"] = (int(m.group(1)) / 1000, page)
        m = re.search(r"(\d(?:\.\d)?)\"\s*CONCRETE (?:BASE|SLAB|FLOOR)", text)
        if m and "slab" not in found:
            found["slab"] = (float(m.group(1)) * inch, page)
        m = re.search(
            r"(\d{3})\s*(?:MM\s*)?X\s*(\d{3})\s*(?:MM\s*)?STRIP FOOTING", text
        )
        if m and "footing" not in found:
            a, b = sorted(int(v) / 1000 for v in m.groups())
            found["footing"] = ((b, a), page)  # width, depth
        m = re.search(
            r"(\d{3})\s*(?:MM\s*)?(CMU|CONCRETE|CONC\.?) FOUNDATION WALL", text
        )
        if m and "wall" not in found:
            found["wall"] = ((int(m.group(1)) / 1000, m.group(2)), page)
        m = re.search(
            r"FOUND(?:ED)? AT (?:MIN\.?|MINIMUM)?\s*(\d{3,4})\s*MM DEPTH", text
        )
        if m and "depth" not in found:
            found["depth"] = (int(m.group(1)) / 1000, page)
        m = re.search(r"(\d{2,3})\s*MM\s*(?:\d{2}\s*MPA\s*)?CONCRETE SLAB", text)
        if m and "slab" not in found:
            found["slab"] = (int(m.group(1)) / 1000, page)
    doc.close()
    return found


def typical_concrete(walls, pdf_path=None):
    """Foundation concrete when there's no readable foundation plan: slab
    under the ground floor outline, foundation wall and footing round it.
    Sizes written in the structural notes are used when found (inferred);
    otherwise code minimums (assumed)."""
    from embodied_carbon.concrete import load_factors as concrete_factors
    from embodied_carbon.concrete import match_factor

    ground = walls["storeys"][0]
    perimeter = ground["perimeter_m"]
    mixes = concrete_factors()
    sizes = foundation_sizes(pdf_path) if pdf_path else {}
    wall_t, wall_kind = sizes.get("wall", ((FROST_WALL_M[0], "CONCRETE"), None))[0]
    depth = sizes.get("depth", (FROST_WALL_M[1], None))[0]
    footing = sizes.get("footing", (FOOTING_M, None))[0]
    slab_t = sizes.get("slab", (TYPICAL_SLAB_M, None))[0]

    def how(keys):
        pages = sorted({sizes[k][1] for k in keys if k in sizes})
        if not pages:
            return "assumed", "NOT ON DRAWINGS: typical foundation assumed"
        missing = [k for k in keys if k not in sizes]
        note = f"sizes from structural notes (page {', '.join(map(str, pages))})"
        note += " x ground floor outline"
        if missing:
            note += f"; {', '.join(missing)} NOT ON DRAWINGS (code minimum)"
        if wall_kind == "CMU" and "wall" in keys:
            note += "; CMU wall counted as concrete (approximation)"
        return ("inferred" if not missing else "assumed"), note

    wall_status, wall_note = how(["wall", "depth", "footing"])
    slab_status, slab_note = how(["slab"])
    lines = [
        {
            "element": f"Foundation wall {wall_t * 1000:.0f} mm + footing "
            f"{footing[0] * 1000:.0f}x{footing[1] * 1000:.0f}",
            "plan_area_m2": perimeter * wall_t,
            "depth_m": depth,
            "volume_m3": perimeter * (wall_t * depth + footing[0] * footing[1]),
            "mix": {"strength_mpa": 25, "air": "yes", "exposure": ""},
            "status": wall_status,
            "note": wall_note,
        },
        {
            "element": f"Slab on grade {slab_t * 1000:.0f} mm",
            "plan_area_m2": ground["floor_area_m2"],
            "depth_m": slab_t,
            "volume_m3": ground["floor_area_m2"] * slab_t,
            "mix": {"strength_mpa": 25, "air": "no", "exposure": "N"},
            "status": slab_status,
            "note": slab_note,
        },
    ]
    for line in lines:
        line["factor"] = match_factor(mixes, line["mix"])
        line["kgco2e"] = line["volume_m3"] * float(line["factor"]["gwp_kgco2e_per_m3"])
        if line["status"] == "assumed":
            line["ask"] = ask(
                "foundation_sizes", "What are the foundation wall, footing and slab sizes?", "code minimum"
            )
    return {"lines": lines, "pages": sorted({v[1] for v in sizes.values()})}


SQFT_TO_M2 = 0.09290304
AREA_TEXT = re.compile(
    r"(?:(?:GROSS|TOTAL|BUILDING|FLOOR|LIVING|HEATED|CONDITIONED)\s+(?:FLOOR\s+)?AREA"
    r"|BUILDING FOOTPRINT)"
    r"[^\d]{0,40}?([\d,]+(?:\.\d+)?)\s*(M2|M\u00b2|SQ\.?\s*M|SQ\.?\s*FT|SF|FT2|FT\u00b2)",
)

# Area written before what it measures: "PROPOSED 576 SF DETACHED ACCESSORY
# DWELLING UNIT" (US ADU sets).
AREA_BEFORE = re.compile(
    r"([\d,]+(?:\.\d+)?)\s*(SF|SQ\.?\s*FT|FT2|M2|SQ\.?\s*M)\s+(?:DETACHED\s+|ATTACHED\s+)?"
    r"(?:ACCESSORY DWELLING UNIT|ADU|DWELLING UNIT|GARDEN SUITE|LANEWAY SUITE|HOUSE)"
)


def text_floor_area(doc):
    """Biggest floor area printed on the drawings (area tables, code
    matrix), in m2, with the page it is on; None if there isn't one."""
    best = None
    for index, page in enumerate(doc):
        text = " ".join(page.get_text().upper().split())
        storeys = re.search(r"NUMBER OF STOREYS\s*(\d)", text)
        for match in [*AREA_TEXT.finditer(text), *AREA_BEFORE.finditer(text)]:
            value, unit = match.groups()
            m2 = float(value.replace(",", ""))
            if "F" in unit:
                m2 *= SQFT_TO_M2
            if "FOOTPRINT" in match.group(0) and storeys:
                m2 *= int(storeys.group(1))  # footprint x storeys
            if 10 < m2 < 5000 and (best is None or m2 > best[0]):
                best = (m2, index + 1)
    return best


BENCHMARKS_CSV = FACTORS_DIR / "benchmarks.csv"


def benchmark_rows(rows, floor_area, page):
    """Rough rows (kgCO2e per m2 of floor) for every category the takeoff
    couldn't measure. Used only when no floor plan could be measured."""
    with open(BENCHMARKS_CSV, newline="") as f:
        marks = list(csv.DictReader(f))
    have = {row["category"] for row in rows}
    return [
        {
            "category": m["category"],
            "assembly": "EST",
            "item": f"{m['category'].lower()}: rough estimate by floor area",
            "qty": floor_area,
            "unit": "m2",
            "material": "benchmark",
            "kgco2e": floor_area * float(m["kg_per_m2"]),
            "kg_per_unit": float(m["kg_per_m2"]),
            "status": "assumed",
            "sheets": f"page {page} (floor area in text)" if page else "",
            "note": f"NOT MEASURED: {m['kg_per_m2']} kgCO2e/m2, {m['basis']}",
            "factor": "Benchmark from this tool's own full takeoffs (not an EPD)",
            "factor_key": "benchmark",
        }
        for m in marks
        if m["category"] not in have
    ]


def attempt(gaps, step, fn, *args, default=None):
    """Run one takeoff step; if the drawings don't let it run, record a gap
    and carry on with the rest instead of failing the whole set."""
    try:
        return fn(*args)
    except Exception as e:  # noqa: BLE001 - any failure in a step becomes a gap
        gaps.append(
            {
                "step": step,
                "lost": LOST[step],
                "reason": str(e) or type(e).__name__,
                "action": ACTIONS.get(step, "not counted"),
            }
        )
        return default


def envelope_takeoff(pdf_path, engine="rules"):
    doc = pymupdf.open(pdf_path)
    gaps = []
    notes = []
    assemblies = attempt(gaps, "assemblies", read_assemblies, pdf_path, default={})
    walls = attempt(gaps, "walls", wall_takeoff, pdf_path)
    roof = attempt(gaps, "roof", roof_takeoff, pdf_path)
    concrete = attempt(gaps, "concrete", concrete_takeoff, pdf_path)
    steel = attempt(gaps, "steel", steel_takeoff, pdf_path)
    f = attempt(gaps, "framing", framing_rules, doc, pdf_path, notes, default=None)
    if f is None:
        f = framing_from_build_ups(assemblies, notes)
    openings = attempt(
        gaps,
        "openings",
        opening_takeoff,
        pdf_path,
        default={"lines": [], "window_styles": {}, "door_types": {}, "glazing": None},
    )
    if concrete is None and walls:
        concrete = typical_concrete(walls, pdf_path)
        if concrete["pages"]:
            for g in gaps:
                if g["step"] == "concrete":
                    g["action"] = (
                        "estimated from the floor outline with sizes from the "
                        f"structural notes (page {', '.join(map(str, concrete['pages']))})"
                    )
    elif concrete is None:
        for g in gaps:
            if g["step"] == "concrete":
                g["action"] = "not counted"
    beam, slab = concrete["lines"] if concrete else (None, None)
    concrete_kg = beam["kgco2e"] + slab["kgco2e"] if concrete else 0.0

    have_table = bool(assemblies)
    reads = attempt(gaps, "specs", read_specs, pdf_path, default=None)
    # hybrid: the rules always run; Claude is asked only to fill what they
    # couldn't read, and only when a key is set (else plain rules, no gap)
    from embodied_carbon import api

    why = ai_needed(assemblies, gaps, walls)
    ai = None
    if engine == "api" or (engine == "hybrid" and why and api.available()):
        ai = use_api(pdf_path, assemblies, gaps, notes)
    if ai:
        ai_reason = "AI asked because: " + ("; ".join(why) or "requested")
    elif engine == "hybrid" and not why:
        ai_reason = "AI not needed: the drawing rules read every schedule"
    elif engine == "hybrid" and not api.available():
        ai_reason = "AI not set up on this server: drawing rules only"
    else:
        ai_reason = "drawing rules only"

    def layers_of(tag, what):
        """The A003 recipe for a tag; a typical build-up (and a gap) when the
        drawings don't give one."""
        if tag not in assemblies:
            assemblies[tag] = typical_assembly(tag)
            if have_table:  # table read, but this type isn't in it
                gaps.append(
                    {
                        "step": "assemblies",
                        "lost": what,
                        "reason": f"{tag} not in the assembly table",
                        "action": "typical code build-up used (assumed)",
                    }
                )
        return assemblies[tag]

    joist_spacing = f["tji"][1] if f["tji"] else DEFAULTS["spacing_mm"]
    if not f["tji"]:
        notes.append(f"NOT ON DRAWINGS: I-joist spacing, {joist_spacing} used")
    # What each framing row says about where its sizes come from, and what
    # to ask when they are not on the drawings.
    said = f.get("said", {})
    left = (reads or {}).get("left_open", {})
    joist_frame = {"joist_spacing": joist_spacing}
    if f["tji"]:
        series = left.get("joist")
        joist_frame["joist_note"] = f"{said['tji']}: joist metres = floor area / spacing" + (
            f'; joist series left to the supplier ("{series[1]}", page {series[0]}): '
            "industry-average I-joist EPD per metre" if series else ""
        )
    else:
        joist_frame["joist_note"] = f"I-joist spacing NOT ON DRAWINGS: {joist_spacing} mm used"
        joist_frame["joist_ask"] = ask(
            "joist_spacing_mm", "What is the spacing of the floor joists?", joist_spacing, "mm"
        )
    parts = []
    wall_pieces = []
    if walls:
        wall_pieces = wall_framing(walls, openings["lines"], f)
        if layers_of(walls["wall_type"], "exterior wall layers"):
            wall_frame = {"m3": pieces_m3(wall_pieces), "depth": f["stud_depth"], "note": said.get("wall", "")}
            if "NOT ON DRAWINGS" in wall_frame["note"]:
                wall_frame["ask"] = ask(
                    "wall_framing", "What are the exterior wall stud size and spacing?",
                    f"38x{f['stud_depth']} @ {f['stud_spacing']}",
                )
            parts.append((walls["wall_type"], walls["net_area_m2"], wall_frame, None))
    roof_pieces = []
    tags = [x["tag"] for x in roof["faces"]] if roof else []
    for tag, area in sorted(roof["by_type"].items()) if roof else []:
        assembly = layers_of(tag, "roof layers")
        if not assembly:
            continue
        faces = [x for x in roof["faces"] if x["tag"] == tag]
        layers = " ".join(layer["material"] for layer in assembly["layers"])
        ceiling = None
        if "I-JOIST" in layers:
            pieces, depth = [], f["tji"][0] if f["tji"] else 302
        elif "ROOF TRUSS" in layers or (not f["joists"] and f["truss_spacing"]):
            spacing = f["truss_spacing"] or 600
            pieces, depth = truss_framing(faces, spacing, tags), TRUSS_MEMBER_MM
            if "ROOF TRUSS" in layers:
                ceiling = sum(x["plan_area_m2"] for x in faces)
        else:
            depth, spacing = f["joists"] or (
                LUMBER_DEPTH_MM[10],
                DEFAULTS["spacing_mm"],
            )
            if not f["joists"]:
                notes.append(
                    f"NOT ON DRAWINGS: {tag} roof joists, 38x{depth} @ {spacing} used"
                )
            pieces = roof_framing(faces, depth, spacing)
        roof_pieces += [(f"{tag} {name}", *rest) for name, *rest in pieces]
        frame = joist_frame | {"m3": pieces_m3(pieces), "depth": depth}
        if pieces and depth == TRUSS_MEMBER_MM:
            open_ = left.get("truss")
            frame["note"] = (
                (said.get("truss") or f"truss spacing NOT ON DRAWINGS: {spacing} mm used")
                + f"; truss members NOT ON DRAWINGS: 38x{TRUSS_MEMBER_MM} Fink truss assumed"
                + (f' ("{open_[1]}", page {open_[0]})' if open_ else "")
            )
            frame["ask"] = ask(
                "truss_members", "What size are the roof truss chords and webs?", f"38x{TRUSS_MEMBER_MM}"
            )
        elif pieces and f["joists"]:
            frame["note"] = said.get("joists", "")
        elif pieces:
            frame["note"] = f"roof joists NOT ON DRAWINGS: 38x{depth} @ {spacing} used"
            frame["ask"] = ask(
                "roof_joists", "What size and spacing are the roof joists?", f"38x{depth} @ {spacing}"
            )
        if depth == TRUSS_MEMBER_MM:
            # Only one chord sits in the insulation: the bottom chord under an
            # attic, the top chord in a vaulted (scissor) truss.
            frame["cavity_m3"] = pieces_m3(pieces[:1]) / 2
        parts.append((tag, area, frame, ceiling))

    partitions = {"storeys": [], "thickness_mm": {}, "lengths_m": {}, "areas_m2": {}}
    if walls:
        partitions = attempt(
            gaps,
            "partitions",
            partition_takeoff,
            pdf_path,
            walls,
            assemblies if have_table else {"P": typical_assembly("P")},
            default=partitions,
        )
    for tag, area in sorted(partitions["areas_m2"].items()):
        assembly = layers_of(tag, "interior wall layers")
        framing = next(
            (
                layer
                for layer in assembly["layers"]
                if "FRAMING" in layer["material"].upper()
            ),
            {"material": "", "thickness_mm": None},
        )
        match = re.search(r"@\s*(\d{3})\s*MM", framing["material"].upper())
        spacing = int(match.group(1)) if match else f["stud_spacing"]
        if not match:
            notes.append(
                f"{tag} stud spacing unreadable on A003: {spacing} mm (S101) used"
            )
        # Non-load-bearing walls get a single top plate.
        title = assembly["title"].upper()
        plates = 2 if "NON-LOAD" in title or "PARTITION" in title else f["plates"]
        depth = int(framing["thickness_mm"] or f["stud_depth"])
        length = partitions["lengths_m"][tag]
        pieces = [
            (
                f"{tag} studs",
                math.ceil(area / (spacing / 1000)),
                area / (spacing / 1000),
                depth,
            ),
            (f"{tag} plates", plates, plates * length, depth),
        ]
        wall_pieces += pieces
        how = (
            f'A003 "{framing["material"]}"' if match
            else f"stud spacing unreadable on A003, S101 spacing {spacing} mm"
        ) + ": studs and plates counted over the measured wall lengths"
        parts.append((tag, area, {"m3": pieces_m3(pieces), "depth": depth, "note": how}, None))

    floor = attempt(gaps, "floor", floor_type, doc, pdf_path, assemblies)
    upper = sum(s["floor_area_m2"] for s in walls["storeys"][1:]) if walls else 0
    if upper and not floor:
        floor = "F"
    if upper:
        layers_of(floor, "upper floor layers")
        depth = f["tji"][0] if f["tji"] else 302
        frame = joist_frame | {"m3": 0.0, "depth": depth}
        frame["m3"] = upper / (joist_spacing / 1000) * ijoist_m3_per_m(depth)
        parts.append((floor, upper, frame, None))
    if slab and layers_of("F1", "slab insulation and base"):
        parts.append(("F1", slab["plan_area_m2"], {"m3": 0.0, "depth": None}, None))
    if walls and beam and layers_of("N1", "foundation insulation"):
        parts.append(
            (
                "N1",
                walls["perimeter_m"] * beam["depth_m"],
                {"m3": 0.0, "depth": None},
                None,
            )
        )
    factors = load_factors()
    lines = []
    for tag, area, frame, ceiling in parts:
        lines += assembly_lines(tag, assemblies[tag], area, frame, ceiling, reads)
    lines += opening_lines(openings, reads)
    for line in lines:
        if line["material"]:
            line["kgco2e"] = line_carbon(line, factors[line["material"]])
    doc.close()
    refs = sheet_refs(pdf_path)
    rows = boq_rows(lines, factors, concrete, steel, refs)
    floor_area = sum(s["floor_area_m2"] for s in walls["storeys"]) if walls else 0.0
    if not walls:
        # Last resort: no plan could be measured. Floor area from the
        # drawings' text gives a rough estimate of the frame and envelope.
        found = text_floor_area(pymupdf.open(pdf_path))
        if not found and ai and ai["floor_area_m2"] > 0:
            found = (ai["floor_area_m2"], ai["floor_area_page"] or None)
            notes.append("Floor area read by API")
        floor_area, page = found or (0.0, None)
        rows += benchmark_rows(rows, floor_area, page)
        if page:
            notes.append(
                f"Floor area {floor_area:.0f} m2 read from text on page {page}"
            )
        else:
            gaps.append(
                {
                    "step": "walls",
                    "lost": "floor area",
                    "reason": "no floor plan measured and no floor area printed",
                    "action": "enter the floor area under project facts for a rough estimate",
                }
            )
    return {
        "boq": rows,
        "total_kg": sum(row["kgco2e"] for row in rows),
        "floor_area_m2": floor_area,
        "lines": lines,
        "factors": factors,
        "areas": {tag: area for tag, area, _, _ in parts},
        "partitions": partitions,
        "walls": walls,
        "roof": roof,
        "pieces": {"wall": wall_pieces, "roof": roof_pieces},
        "notes": notes,
        "gaps": gaps,
        "sheets": index_sheets(pdf_path),
        "concrete_kg": concrete_kg,
        "steel": steel["carbon"] if steel else {},
        "pile": steel["pile"] if steel else None,
        "pile_types": steel["pile_types"] if steel else [],
        "api": ai["usage"] if ai else None,
        "ai_reason": ai_reason,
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
    print(
        f"{'asm':<5}{'layer':<44}{'mm':>5}{'solid':>7}{'qty':>9} {'unit':<5}{'kgCO2e':>8}"
    )
    skipped = []
    for line in r["lines"]:
        if not line["material"]:
            skipped.append(f"{line['assembly']} {line['layer']}")
            continue
        print(
            f"{line['assembly']:<5}{line['layer'][:43]:<44}{line['thickness_mm']:>5.0f}"
            f"{line['solid']:>7.0%}{line['qty']:>9.2f} {line['unit']:<5}{line['kgco2e']:>8.0f}"
            + (f"  * {line['note']}" if line["note"] else "")
        )
    print()
    totals = {}
    for line in r["lines"]:
        if line["material"]:
            qty, kg, _ = totals.get(line["material"], (0.0, 0.0, ""))
            totals[line["material"]] = (
                qty + line["qty"],
                kg + line["kgco2e"],
                line["unit"],
            )
    print(f"{'material':<28}{'qty':>9} {'unit':<5}{'kgCO2e':>8}   source")
    for material, (qty, kg, unit) in sorted(totals.items(), key=lambda t: -t[1][1]):
        f = r["factors"][material]
        print(
            f"{material:<28}{qty:>9.2f} {unit:<5}{kg:>8.0f}   {f['source']}, {f['epd_id']}, "
            f"valid to {f['valid_until']}"
        )
    envelope_kg = sum(kg for _, kg, _ in totals.values())
    print(f"{'Wood, insulation, boards, steel':<34}{envelope_kg:>9.0f}")
    print(f"{'Concrete (Phase 1)':<34}{r['concrete_kg']:>9.0f}")
    steel = r["steel"]
    print(f"{'Rebar':<34}{steel.get('rebar', 0):>9.0f}")
    pile_kg = steel.get("steel_pipe", 0) + steel.get("steel_plate", 0)
    print(f"{'Screw piles':<34}{pile_kg:>9.0f}")
    total = r["total_kg"]
    print(f"{'Total so far, A1-A3':<34}{total:>9.0f} kgCO2e")
    picked = sum(kg for m, (_, kg, _) in totals.items() if m in PICKED)
    print(f"  of which {picked:.0f} is cladding + roofing (placeholders on drawings)")
    print()
    print("Not counted (thin films, or product/size not on the drawings):")
    for item in skipped:
        print(f"  {item}")
    print()
    by_cat = {}
    for row in r["boq"]:
        by_cat[row["category"]] = by_cat.get(row["category"], 0.0) + row["kgco2e"]
    assumed = sum(row["kgco2e"] for row in r["boq"] if row["status"] == "assumed")
    print(f"{'By category':<30}{'kgCO2e':>9}{'share':>8}")
    for cat, kg in sorted(by_cat.items(), key=lambda kv: -kv[1]):
        print(f"  {cat:<28}{kg:>9.0f}{kg / total:>8.0%}")
    print(f"  {'Total A1-A3':<28}{total:>9.0f}")
    if r["floor_area_m2"]:
        print(
            f"Floor area {r['floor_area_m2']:.0f} m2 (all storeys, outside face of walls): "
            f"{total / r['floor_area_m2']:.0f} kgCO2e/m2"
        )
    if total:
        print(
            f"Measured {1 - assumed / total:.0%} of the carbon; assumed {assumed / total:.0%}"
        )
    if r["gaps"]:
        print()
        print("GAP REPORT: could not read these, so they are NOT in the total:")
        for g in r["gaps"]:
            print(f"  {g['lost']}: {g['reason']}")
    out = Path("data/out") / f"{Path(sys.argv[1]).stem}_boq.csv"
    if r["boq"]:
        write_boq(r["boq"], out)
    print(f"Bill of quantities: {out}")
