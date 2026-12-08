"""Carbon for anything built from a material list, with no drawing set.

Drawings are one way in. A deck, a fence, a garage slab, an addition, a
small commercial job or a renovation often comes as a list instead: an
estimator's bill of quantities, a supplier quote, or a few dimensions.
This module turns such a list into the same JSON result a drawing set
gives (report.py), so the web app shows it the same way: total, rows with
their EPD, swaps, life cycle stages and the gap report.

Each row says what it is (a material key, or free text such as
"2x6 SPF joists" or "32 MPa concrete"), how much, and in what unit. Rows
are converted to the unit of the material's EPD:

- volume materials (wood, boards, insulation, concrete, gravel, blocks)
  take m3, ft3, yd3, an area with a thickness (or an R-value for
  insulation), a length with a lumber size, board feet, or a mass;
- steel takes a mass, a volume (7850 kg/m3), or a length when the size
  gives kg per metre (rebar bar size, W shape);
- cladding, roofing, windows and doors take an area;
- I-joists take a length.

A row we can't match or convert is never guessed: it goes to the gap
report with what to enter. Every default (concrete strength, window
type, batt type) is written on the row and the row is marked assumed.

Rows marked "existing" (kept in a renovation or addition) are not counted
in the total. They are listed apart as carbon the project does not spend
by keeping them, the way Architecture 2030's CARE tool compares reuse
with new construction.

Templates turn a few dimensions into a starting list for common jobs
that are not houses: a wood deck, a concrete slab, a wood fence, a
concrete wall. Each row says the rule it was counted by, and the user can
edit any of them before the estimate is run.
"""

import csv
import math
import re

from embodied_carbon.concrete import load_factors as load_mixes
from embodied_carbon.envelope import kg_per_m3, load_factors
from embodied_carbon.ranges import carbon_range
from embodied_carbon.report import VERSION
from embodied_carbon.stages import FACTORS_DIR, life_cycle
from embodied_carbon.substitutions import rank_swaps

STEEL_KG_M3 = 7850  # density of carbon steel (CSA G40.21 / ASTM A6 weight tables)
# CSA G30.18 bar sizes: kg per metre
REBAR_KG_M = {10: 0.785, 15: 1.570, 20: 2.355, 25: 3.925, 30: 5.495, 35: 7.850}
# nominal 2x / 1x / 4x / 6x lumber -> dressed size in mm (CSA O141)
DRESSED_MM = {1: 19, 2: 38, 3: 64, 4: 89, 6: 140, 8: 184, 10: 235, 12: 286}
# board feet are nominal (1 in x 12 in x 1 ft); dressed 2x6 holds 38x140
# of the nominal 50.8x152.4 mm, so 0.687 of the board-foot volume is wood
BOARD_FOOT_M3 = 0.00235974
DRESSED_SHARE = 38 * 140 / (50.8 * 152.4)
WHOLE = "Whole building"

# Material keys and the words that name them. First match wins, so the
# specific names come before the general ones. A third value is the note
# for a general word that leaves the product open (the row is then assumed).
NAMES = [
    ("glass_mat_gypsum_sheathing", ["GLASS MAT", "GLASS-MAT", "DENSGLASS", "DENS-GLASS"]),
    ("gypsum_board_type_x", ["GYPSUM", "DRYWALL", "SHEETROCK", "PLASTERBOARD"]),
    ("fibreglass_loose_fill", ["LOOSE FILL", "LOOSE-FILL", "BLOWN FIBREGLASS", "BLOWN FIBERGLASS", "BLOWN-IN"]),
    ("cellulose_dense_pack", ["CELLULOSE"]),
    ("mineral_wool_board", ["MINERAL WOOL BOARD", "STONE WOOL BOARD", "ROCKWOOL BOARD", "ROCK WOOL BOARD",
                            "COMFORTBOARD", "MINERAL FIBRE BOARD", "MINERAL FIBER BOARD"]),
    ("mineral_wool_batt", ["MINERAL WOOL", "STONE WOOL", "ROCKWOOL", "ROCK WOOL", "COMFORTBATT", "MINERAL FIBRE"]),
    ("fibreglass_batt", ["FIBREGLASS", "FIBERGLASS", "GLASS FIBRE", "GLASS FIBER", "PINK BATT"]),
    ("xps_insulation", ["XPS", "EXTRUDED POLYSTYRENE", "FOAMULAR", "STYROFOAM"]),
    ("eps_insulation", ["EPS", "EXPANDED POLYSTYRENE", "PLASTISPAN"]),
    ("i_joist", ["I-JOIST", "I JOIST", "IJOIST", "TJI"]),
    ("osb", ["OSB", "ORIENTED STRAND"]),
    ("softwood_plywood", ["PLYWOOD", "PLY"]),
    ("steel_door", ["STEEL DOOR"]),
    ("pvc_window_fixed", ["FIXED WINDOW", "PICTURE WINDOW"]),
    ("pvc_window_sliding", ["SLIDING WINDOW", "SLIDER WINDOW", "SLIDER"]),
    ("pvc_window_awning", ["AWNING WINDOW", "AWNING"]),
    ("pvc_window_casement", ["CASEMENT WINDOW", "CASEMENT"]),
    ("fibre_cement_cladding", ["FIBRE CEMENT", "FIBER CEMENT", "HARDIE", "HARDIEPLANK"]),
    ("vinyl_siding", ["VINYL SIDING", "VINYL"]),
    ("asphalt_shingles", ["SHINGLE", "SHINGLES"]),
    ("steel_roofing", ["METAL ROOF", "STEEL ROOF", "STANDING SEAM", "METAL SIDING", "STEEL SIDING",
                       "METAL CLADDING", "STEEL CLADDING", "METAL ROOFING", "STEEL ROOFING"]),
    ("concrete_block", ["CONCRETE BLOCK", "CMU", "CINDER BLOCK", "MASONRY UNIT", "BLOCK WALL", "BLOCKWORK"]),
    ("rebar", ["REBAR", "REINFORCING BAR", "REINFORCING STEEL", "REINFORCEMENT", "WELDED WIRE", "WIRE MESH"]),
    ("concrete", ["CONCRETE", "READY MIX", "READY-MIX", "REDI-MIX", "READYMIX", "MPA"]),
    ("structural_steel", ["STRUCTURAL STEEL", "WIDE FLANGE", "W-SECTION", "W SECTION", "STEEL BEAM",
                          "STEEL COLUMN", "STEEL ANGLE", "STEEL CHANNEL", r"\bW ?\d+ ?[X×] ?\d"]),
    ("steel_pipe", ["HSS", "STEEL TUBE", "STEEL PIPE", "SCREW PILE", "HELICAL PILE", "STEEL POST"]),
    ("steel_plate", ["STEEL PLATE"]),
    ("cold_formed_steel", ["STEEL STUD", "METAL STUD", "COLD-FORMED", "COLD FORMED", "LIGHT GAUGE",
                           "Z-GIRT", "STEEL TRACK", "STEEL JOIST"]),
    ("gravel_base", ["GRAVEL", "CRUSHED", "GRANULAR", "AGGREGATE", "ROAD BASE", "CRUSH"]),
    ("softwood_lumber", ["LUMBER", "TIMBER", "STUD", "JOIST", "RAFTER", "DECKING", "FENCE BOARD", "SPF",
                         "PLANK", "FRAMING", "WOOD POST", "WOOD BEAM", "LEDGER", "PRESSURE TREATED",
                         "TREATED", "CEDAR"]),
]
# General words: the product is open, so the row says what we used.
GENERAL = [
    ("pvc_window_casement", ["WINDOW"],
     "window type not named: PVC casement used (the higher-carbon opening type on file)"),
    ("steel_door", ["DOOR"], "door type not named: insulated steel door used"),
    ("fibreglass_batt", ["BATT", "INSULATION"],
     "insulation type not named: glass fibre batt used"),
    ("flat_glass", ["GLASS"], "glass only (no frame); EPD expired Dec 2024, no newer one found"),
    ("softwood_lumber", ["WOOD", "POST", "BEAM", "BOARD", r"\b\d+ ?X ?\d+\b"],
     "wood product not named: softwood lumber used"),
]
# Words for materials we have no EPD for: say so instead of guessing.
NO_EPD = [
    (["ASPHALT", "BLACKTOP", "PAVING"], "asphalt paving",
     "ask the paving supplier for the mix's EPD (NAPA Emerald Eco-Label); none is on file"),
    (["ALUMINUM", "ALUMINIUM"], "aluminum", "no aluminum EPD on file yet"),
    (["BRICK"], "clay brick", "no brick EPD on file yet"),
    (["PAVER", "PAVING STONE", "INTERLOCK"], "concrete pavers", "no paver EPD on file yet"),
    (["STONE", "ROCK", "BOULDER"], "natural stone", "no stone EPD on file yet"),
    (["COMPOSITE DECK", "TREX"], "composite decking", "no composite decking EPD on file yet"),
    (["SPRAY FOAM", "SPF FOAM", "POLYURETHANE"], "spray foam", "no spray foam EPD on file yet"),
]
EXTRA_NOTES = {
    "softwood_lumber": "treatment chemicals and wood species not counted: softwood lumber EPD (SPF) used",
}

# unit word -> (kind, factor to SI: m3, m2, m, kg, board foot, each)
UNIT_WORDS = {
    "volume": (1.0, ["m3", "m³", "cu m", "cum", "cubic metre", "cubic metres", "cubic meter", "cubic meters"]),
    "volume_yd": (0.764555, ["yd3", "yd³", "cy", "cu yd", "cubic yard", "cubic yards", "yard", "yards"]),
    "volume_ft": (0.0283168, ["ft3", "ft³", "cf", "cu ft", "cubic foot", "cubic feet"]),
    "area": (1.0, ["m2", "m²", "sqm", "sq m", "sm", "square metre", "square metres", "square meter",
                   "square meters"]),
    "area_ft": (0.092903, ["ft2", "ft²", "sf", "sq ft", "sqft", "square foot", "square feet"]),
    "length": (1.0, ["m", "lm", "lin m", "metre", "metres", "meter", "meters", "linear metre", "linear metres"]),
    "length_ft": (0.3048, ["ft", "lf", "lin ft", "foot", "feet", "linear foot", "linear feet"]),
    "mass": (1.0, ["kg", "kgs", "kilogram", "kilograms"]),
    "mass_t": (1000.0, ["t", "tonne", "tonnes", "mt", "metric ton", "metric tons"]),
    "mass_lb": (0.453592, ["lb", "lbs", "pound", "pounds"]),
    "mass_ton": (907.185, ["ton", "tons", "short ton", "short tons"]),
    "board_feet": (1.0, ["fbm", "bf", "bd ft", "board foot", "board feet", "fbm."]),
    "board_feet_k": (1000.0, ["mbf", "mfbm"]),
    "count": (1.0, ["each", "ea", "pcs", "pc", "piece", "pieces", "no", "nr", "count", "unit", "units"]),
}
UNITS = {}
for _kind, (_k, _words) in UNIT_WORDS.items():
    for _w in _words:
        UNITS[_w] = (_kind.split("_")[0] if _kind != "board_feet_k" else "board", _k)
UNITS.update({w: ("board", 1.0) for w in UNIT_WORDS["board_feet"][1]})


class Gap(Exception):
    """A row that can't be counted: why, and what to enter instead."""

    def __init__(self, reason, action):
        super().__init__(reason)
        self.reason, self.action = reason, action


def load_masses(folder=FACTORS_DIR):
    with open(folder / "lifecycle.csv", newline="") as f:
        return {r["material"]: r for r in csv.DictReader(f)}


def unit_of(material, factors):
    """The quantity unit the material's EPD (and the rest of the engine) uses."""
    if material == "concrete":
        return "m3"
    f = factors[material]
    if f.get("gwp_kgco2e_per_tonne") or material == "flat_glass":
        return "kg"
    if f.get("declared_volume_m3"):
        return "m3"
    return "m" if material == "i_joist" else "m2"


def words_match(text, word):
    if word.startswith("\\"):
        return re.search(word, text) is not None
    # whole words, plural allowed ("WINDOWS" names a window)
    return re.search(rf"(?<![A-Z0-9]){re.escape(word)}S?(?![A-Z0-9])", text) is not None


def identify(text, given=None, factors=None):
    """(material key, note) for a row, or raise Gap. `given` is a key the
    user picked, which wins over the text."""
    factors = factors or load_factors()
    if given:
        if given != "concrete" and given not in factors:
            raise Gap(f"no material called {given}", "pick a material from the list")
        return given, ""
    t = (text or "").upper()
    for key, words in NAMES:
        if any(words_match(t, w) for w in words):
            return key, ""
    for words, what, action in NO_EPD:
        if any(words_match(t, w) for w in words):
            raise Gap(f"{what}: no EPD on file", action)
    for key, words, note in GENERAL:
        if any(words_match(t, w) for w in words):
            return key, note
    raise Gap("material not recognised", "pick the material from the list, or name it (e.g. 2x6 lumber, 25 MPa concrete)")


def parse_unit(unit):
    u = re.sub(r"\s+", " ", (unit or "").strip().lower()).rstrip(".")
    if u in UNITS:
        return UNITS[u]
    raise Gap(f"unit '{unit}' not understood", "use m3, m2, m, kg, t, ft3, yd3, ft2, ft, lb or board feet")


def lumber_section_mm(text):
    """(width, depth) in mm from '2x6', '38x140', '4x4' or '6x6' in the text."""
    m = re.search(r"(\d+(?:\.\d+)?)\s*[Xx×]\s*(\d+(?:\.\d+)?)", text or "")
    if not m:
        return None
    a, b = float(m.group(1)), float(m.group(2))
    if a <= 12 and b <= 12:  # nominal inches
        if int(a) not in DRESSED_MM or int(b) not in DRESSED_MM:
            return None
        return DRESSED_MM[int(a)], DRESSED_MM[int(b)]
    return a, b  # already mm


def steel_kg_per_m(material, text):
    """kg per metre from a rebar bar size (10M) or a W shape (W250x33 metric,
    W10x22 imperial lb/ft), else None."""
    t = (text or "").upper()
    if material == "rebar":
        m = re.search(r"\b(10|15|20|25|30|35)\s*M\b", t)
        return (REBAR_KG_M[int(m.group(1))], f"{m.group(1)}M bar {REBAR_KG_M[int(m.group(1))]} kg/m (CSA G30.18)") if m else None
    if material == "structural_steel":
        m = re.search(r"\bW\s*(\d+)\s*[X×]\s*(\d+(?:\.\d+)?)", t)
        if not m:
            return None
        depth, weight = float(m.group(1)), float(m.group(2))
        if depth <= 44:  # imperial W shapes: depth in inches, weight in lb/ft
            kg_m = weight * 0.453592 / 0.3048
            return kg_m, f"W{m.group(1)}x{m.group(2)}: {m.group(2)} lb/ft = {kg_m:.1f} kg/m"
        return weight, f"W{m.group(1)}x{m.group(2)}: {weight:g} kg/m"
    return None


def num(v):
    if v in (None, ""):
        return None
    try:
        x = float(str(v).replace(",", ""))
    except ValueError:
        raise Gap(f"'{v}' is not a number", "enter a number") from None
    if not math.isfinite(x) or x < 0:
        raise Gap(f"'{v}' is not a quantity", "enter a number of zero or more")
    return x


def to_engine_qty(item, material, factors, masses):
    """(quantity in the EPD's unit, how it was converted, assumed?)."""
    text = item.get("description") or ""
    qty = num(item.get("qty"))
    if qty is None:
        raise Gap("no quantity", "enter how much")
    kind, k = parse_unit(item.get("unit") or "")
    target = unit_of(material, factors)
    si = qty * k
    unit_in = item.get("unit")
    f = factors.get(material, {})
    is_insulation = target == "m3" and f.get("declared_unit", "").find("RSI") >= 0
    thick = num(item.get("thickness_mm"))
    rsi = num(item.get("rsi"))
    r_imp = num(item.get("r_value"))
    if rsi is None and r_imp is not None:
        rsi = r_imp * 0.1761  # R (ft2.F.h/Btu) to RSI (m2.K/W)

    if target == "kg":
        if kind == "mass":
            return si, "" if k == 1 else f"{qty:g} {unit_in} = {si:,.1f} kg", False
        if kind == "volume":
            if material == "flat_glass":
                raise Gap("glass given by volume", "enter glass by mass (kg)")
            return si * STEEL_KG_M3, f"{si:g} m3 x {STEEL_KG_M3} kg/m3", False
        if kind == "length":
            per = steel_kg_per_m(material, text)
            if per:
                return si * per[0], f"{si:,.1f} m x {per[1]}", False
            raise Gap("steel given by length with no size",
                      "add the bar size (10M, 15M) or W shape (W250x33) to the description, or enter kg")
        raise Gap(f"{material.replace('_', ' ')} given in {unit_in}", "enter steel by mass (kg, t or lb)")

    if target == "m2":
        if kind == "area":
            return si, "" if k == 1 else f"{qty:g} {unit_in} = {si:,.2f} m2", False
        raise Gap(f"{material.replace('_', ' ')} given in {unit_in}", "enter the area (m2 or ft2)")

    if target == "m":
        if kind == "length":
            return si, "" if k == 1 else f"{qty:g} {unit_in} = {si:,.1f} m", False
        raise Gap(f"I-joists given in {unit_in}", "enter the length (m or ft)")

    # target m3
    if material == "concrete" or material == "concrete_block":
        what = "concrete"
    else:
        what = material.replace("_", " ")
    if kind == "volume":
        return si, "" if k == 1 else f"{qty:g} {unit_in} = {si:,.3f} m3", False
    if kind == "area":
        if material == "concrete_block":
            raise Gap("concrete block given by wall area",
                      "enter the solid concrete in the blocks (m3) from the supplier's block weight or volume")
        if is_insulation and rsi:
            v = si * rsi * float(f["declared_volume_m3"])
            return v, f"{si:,.1f} m2 at RSI {rsi:.2f}", False
        if thick:
            return si * thick / 1000, f"{si:,.1f} m2 x {thick:g} mm", False
        if material == "gypsum_board_type_x":
            return si * 0.0159, f"{si:,.1f} m2 x 15.9 mm (thickness not given: 5/8 in board, as the EPD)", True
        need = "the thickness (mm) or R-value" if is_insulation else "the thickness (mm)"
        raise Gap(f"{what} given by area with no thickness", f"enter {need}")
    if kind == "length":
        if material == "softwood_lumber":
            sec = lumber_section_mm(text) or lumber_section_mm(item.get("size") or "")
            if sec:
                v = si * sec[0] * sec[1] / 1e6
                return v, f"{si:,.1f} m of {sec[0]:g}x{sec[1]:g} mm", False
            raise Gap("lumber given by length with no size", "add the size, e.g. 2x6 or 38x140")
        raise Gap(f"{what} given by length", "enter the volume, or the area and thickness")
    if kind == "board":
        if material != "softwood_lumber":
            raise Gap(f"{what} given in board feet", "enter the volume, or the area and thickness")
        v = si * BOARD_FOOT_M3 * DRESSED_SHARE
        return v, f"{si:,.0f} board feet (nominal) x {DRESSED_SHARE:.3f} dressed share", False
    if kind == "mass":
        m = masses.get(material)
        if not m or m["unit"] != "m3":
            raise Gap(f"{what} given by mass with no density on file", "enter the volume")
        dens = float(m["kg_per_unit"])
        return si / dens, f"{si:,.0f} kg / {dens:g} kg/m3 ({m['mass_basis']})", False
    raise Gap(f"{what} given in {unit_in}", "enter m3, or m2 with a thickness")


def pick_mix(text, mixes, strength=None, air=None):
    """(mix row, note, assumed?) for a concrete row."""
    t = (text or "").upper()
    if strength is None:
        m = re.search(r"(\d+(?:\.\d+)?)\s*MPA", t)
        if m:
            strength = float(m.group(1))
        else:
            m = re.search(r"(\d{4})\s*PSI", t)
            if m:
                strength = float(m.group(1)) * 0.00689476
    low = any(w in t for w in ("GUL", "FLY ASH", "PLC", "LOW CARBON", "LOW-CARBON"))
    pool = [r for r in mixes if (r["fly_ash_pct"] != "0") == low] or mixes
    strengths = sorted({int(r["strength_mpa"]) for r in pool})
    notes, assumed = [], False
    if strength is None:
        s = max(strengths)
        notes.append(f"strength not given: {s} MPa (the strongest mix on file, as for exterior flatwork) used")
        assumed = True
    else:
        s = next((x for x in strengths if x >= strength - 0.5), None)
        if s is None:
            s = max(strengths)
            notes.append(f"{strength:g} MPa asked; {s} MPa is the strongest mix on file, so this row is low")
            assumed = True
        elif s != round(strength):
            notes.append(f"{strength:g} MPa asked: next mix on file, {s} MPa, used")
    rows = [r for r in pool if int(r["strength_mpa"]) == s]
    if air is None and "AIR" in t:
        air = "NO AIR" not in t and "WITHOUT AIR" not in t
    named = [r for r in rows if (r["air"] == "yes") == air] if air is not None else []
    if named:
        row = max(named, key=lambda r: float(r["gwp_kgco2e_per_m3"]))
    else:
        row = max(rows, key=lambda r: float(r["gwp_kgco2e_per_m3"]))
        if len(rows) > 1:
            notes.append("air and exposure not given: the higher-carbon mix at that strength used")
            assumed = True
    return row, "; ".join(notes), assumed


FAMILY_CATEGORY = [
    (("concrete", "concrete_block", "gravel_base"), "Concrete and masonry"),
    (("rebar", "structural_steel", "steel_pipe", "steel_plate", "cold_formed_steel"), "Steel"),
    (("softwood_lumber", "softwood_plywood", "osb", "i_joist"), "Wood"),
    (("fibreglass_batt", "mineral_wool_batt", "mineral_wool_board", "xps_insulation", "eps_insulation",
      "fibreglass_loose_fill", "cellulose_dense_pack"), "Insulation"),
    (("gypsum_board_type_x", "glass_mat_gypsum_sheathing"), "Gypsum board"),
    (("fibre_cement_cladding", "vinyl_siding", "steel_roofing", "asphalt_shingles"), "Cladding and roofing"),
    (("pvc_window_fixed", "pvc_window_casement", "pvc_window_awning", "pvc_window_sliding", "steel_door",
      "flat_glass"), "Windows and doors"),
]


def default_category(material):
    return next((c for keys, c in FAMILY_CATEGORY if material in keys), "Other")


def source_of(f):
    return f"{f['source']}, {f['epd_id']}, valid to {f['valid_until']}"


def item_row(item, factors, mixes, masses):
    """One BoQ row (the same fields report.py rows have) for an item."""
    text = item.get("description") or ""
    material, why = identify(text, item.get("material") or None, factors)
    qty, how, assumed = to_engine_qty(item, material, factors, masses)
    # template rows already say how they were counted
    notes = [n for n in (item.get("note") or "", "" if item.get("rule") else how, why) if n]
    if why or item.get("assumed"):  # a reader (ifc.py) can say a row rests on a value it did not find
        assumed = True
    if material == "concrete":
        mix, mix_note, mix_assumed = pick_mix(text, mixes, num(item.get("strength_mpa")), item.get("air"))
        kg = qty * float(mix["gwp_kgco2e_per_m3"])
        factor, key = f"{mix['source']}, {mix['epd_id']}, valid to {mix['valid_until']}", mix["mix"]
        if mix_note:
            notes.append(mix_note)
        assumed = assumed or mix_assumed
    else:
        f = factors[material]
        if f.get("gwp_kgco2e_per_tonne"):
            kg = qty / 1000 * float(f["gwp_kgco2e_per_tonne"])
        elif f.get("declared_volume_m3"):
            kg = qty * kg_per_m3(f)
        else:
            kg = qty * float(f["gwp_kgco2e"])
        factor, key = source_of(f), material
        if material in EXTRA_NOTES and re.search(r"TREATED|CEDAR|PT\b", text.upper()):
            notes.append(EXTRA_NOTES[material])
    status = "assumed" if assumed else ("inferred" if item.get("rule") else "measured")
    group = (item.get("group") or "").strip()[:60]
    return {
        "category": group or default_category(material),
        "assembly": group or "",
        "item": (text or material.replace("_", " ")).strip()[:120],
        "qty": qty,
        "unit": unit_of(material, factors),
        "material": material,
        "kgco2e": kg,
        "status": status,
        "sheets": "",
        "note": "; ".join(([item["rule"]] if item.get("rule") else []) + notes),
        "factor": factor,
        "factor_key": key,
        "floor": WHOLE,
        "by": "rules",
        "source": "entered" if not item.get("rule") else "template",
        "pages": [],
    }


def estimate(items, name="Material list", floor_area_m2=None):
    """A report (same shape as report.report) for a list of items."""
    factors, mixes, masses = load_factors(), load_mixes(), load_masses()
    boq, kept, gaps = [], [], []
    for n, item in enumerate(items, start=1):
        label = (item.get("description") or item.get("material") or f"row {n}").strip()[:80]
        try:
            row = item_row(item, factors, mixes, masses)
        except Gap as g:
            gaps.append({"step": "list", "lost": f"row {n}: {label}", "reason": g.reason, "action": g.action})
            continue
        if item.get("existing"):
            kept.append(row | {"note": "; ".join(x for x in ("existing, kept: not counted", row["note"]) if x)})
        else:
            boq.append(row)
    total = sum(r["kgco2e"] for r in boq)
    area = float(floor_area_m2) if floor_area_m2 else 0.0
    categories = {}
    for r in boq:
        categories[r["category"]] = categories.get(r["category"], 0.0) + r["kgco2e"]
    assumed = sum(r["kgco2e"] for r in boq if r["status"] == "assumed")
    notes = ["Material list: quantities are as entered (or counted from the dimensions on template rows); "
             "nothing here was read off drawings"]
    if kept:
        notes.append(f"{len(kept)} existing row{'s' if len(kept) > 1 else ''} kept, not counted in the total")
    data = {
        "version": VERSION,
        "kind": "list",
        "scanned_pages": [],
        "name": name,
        "engine": "rules",
        "api": None,
        "ai_reason": "",
        "floors": [],
        "by_floor": {WHOLE: total},
        "module": "A1-A3",
        "total_kg": total,
        "floor_area_m2": area,
        "intensity": total / area if area else None,
        "assumed_share": assumed / total if total else 0.0,
        "gaps": gaps,
        "pile_length_m": 0,
        "pile_length_page": None,
        "piles": [],
        "area_source": "entered" if area else "none",
        "sheets": [],
        "categories": dict(sorted(categories.items(), key=lambda kv: -kv[1])),
        "boq": boq,
        "swaps": rank_swaps(boq, total) if total else [],
        "notes": notes,
        "not_counted": [],
        "areas_m2": {},
        "plans": [],
        "roof": None,
        # existing material kept: what it would cost in carbon to make again
        "reused": {"total_kg": sum(r["kgco2e"] for r in kept), "rows": kept},
    }
    data["range"] = carbon_range(data, factors)
    data["stages"] = life_cycle(boq, area)
    if data["stages"]["not_estimated_kg"] > 0:
        gaps.append({"step": "stages", "lost": "stages after A1-A3 for " + ", ".join(data["stages"]["not_estimated"]),
                     "reason": "no mass or service life on file for these rows",
                     "action": "A1-A3 counted, A4-C4 left out for them"})
    if not boq and not kept:
        gaps.append({"step": "list", "lost": "everything", "reason": "no row could be counted",
                     "action": "fix the rows listed above and run the estimate again"})
    return data


def catalogue():
    """Materials a user can pick, with the unit each is counted in and its EPD."""
    factors, mixes = load_factors(), load_mixes()
    out = []
    for key, f in factors.items():
        out.append({
            "key": key,
            "name": key.replace("_", " ").replace("pvc", "PVC").replace("osb", "OSB"),
            "unit": unit_of(key, factors),
            "category": default_category(key),
            "factor": source_of(f),
            "declared_unit": f.get("declared_unit") or "1 tonne",
            "insulation": "RSI" in (f.get("declared_unit") or ""),
        })
    best = max(mixes, key=lambda r: float(r["gwp_kgco2e_per_m3"]))
    out.append({"key": "concrete", "name": "ready-mix concrete", "unit": "m3", "category": "Concrete and masonry",
                "factor": f"{best['source']}, {best['epd_id']}, valid to {best['valid_until']}",
                "declared_unit": "1 m3 (mix picked by strength)", "insulation": False})
    order = [c for _, c in FAMILY_CATEGORY]
    return sorted(out, key=lambda m: (order.index(m["category"]) if m["category"] in order else 99, m["name"]))


# ---------------------------------------------------------------- templates
# Each template turns a few dimensions into rows, and each row names the
# rule it was counted by. The rules are typical Part 9 practice, not a
# design: the user edits any row before running the estimate.

def _row(desc, qty, unit, material, rule, **extra):
    return {"description": desc, "qty": round(qty, 4), "unit": unit, "material": material, "rule": rule} | extra


def deck(length_m, width_m, height_m=0.6, joist_spacing_mm=400, attached=True, group="Deck"):
    """Wood deck on concrete piers. Length runs along the house, width out from it."""
    L, W, H = length_m, width_m, height_m
    gap_mm = 6
    rows = [_row("Decking 2x6 (38x140)", L * W * 0.038 * 140 / (140 + gap_mm), "m3", "softwood_lumber",
                 f"deck area {L:g} x {W:g} m covered by 38x140 boards with {gap_mm} mm gaps", group=group)]
    joists = math.ceil(L * 1000 / joist_spacing_mm) + 1
    rows.append(_row("Joists 2x10 (38x235)", joists * W * 0.038 * 0.235, "m3", "softwood_lumber",
                     f"{joists} joists at {joist_spacing_mm} mm centres, {W:g} m long", group=group))
    rim = 2 * W + (L if not attached else 0)
    beam_lines = max(1, math.ceil(W / 2.4))  # joists span at most ~2.4 m between supports
    beams = beam_lines * L
    rows.append(_row("Beams 3-ply 2x10", beams * 3 * 0.038 * 0.235, "m3", "softwood_lumber",
                     f"{beam_lines} beam line{'s' if beam_lines > 1 else ''} (one per 2.4 m of joist span), "
                     f"{L:g} m each, 3 plies of 38x235", group=group))
    rows.append(_row("Rim and ledger 2x10", (rim + (L if attached else 0)) * 0.038 * 0.235, "m3",
                     "softwood_lumber", f"rim joists {rim:g} m" + (f" + ledger {L:g} m on the house" if attached else ""),
                     group=group))
    posts_per_line = math.ceil(L / 2.4) + 1  # posts at most 2.4 m apart
    posts = beam_lines * posts_per_line
    rows.append(_row("Posts 6x6 (140x140)", posts * H * 0.140 * 0.140, "m3", "softwood_lumber",
                     f"{posts} posts ({posts_per_line} per beam line, at most 2.4 m apart), {H:g} m tall",
                     group=group))
    pier = math.pi * 0.125 ** 2 * 1.2
    rows.append(_row("Concrete piers 250 mm x 1.2 m", posts * pier, "m3", "concrete",
                     f"{posts} piers, 250 mm round tube, 1.2 m deep (below frost; deeper in colder places), 25 MPa no air",
                     group=group, strength_mpa=25, air=False))
    return rows


def slab(length_m, width_m, thickness_mm=100, gravel_mm=150, rebar=False, group="Slab"):
    """Concrete slab on grade: patio, driveway, garage or shed floor."""
    L, W = length_m, width_m
    rows = [_row(f"Concrete slab {thickness_mm:g} mm", L * W * thickness_mm / 1000, "m3", "concrete",
                 f"{L:g} x {W:g} m x {thickness_mm:g} mm, 32 MPa with air (CSA A23.1 C-2, exposed to de-icing salt)",
                 group=group, strength_mpa=32, air=True)]
    if gravel_mm:
        rows.append(_row(f"Gravel base {gravel_mm:g} mm", L * W * gravel_mm / 1000, "m3", "gravel_base",
                         f"{L:g} x {W:g} m x {gravel_mm:g} mm compacted base", group=group))
    if rebar:
        bars = (math.ceil(W / 0.4) + 1) * L + (math.ceil(L / 0.4) + 1) * W
        rows.append(_row("Rebar 10M at 400 mm each way", bars, "m", "rebar",
                         f"{bars:,.0f} m of 10M bar (0.785 kg/m, CSA G30.18), 400 mm grid", group=group))
    return rows


def fence(length_m, height_m=1.8, post_spacing_m=2.4, group="Fence"):
    """Wood privacy fence: posts set in concrete, rails, boards edge to edge."""
    L, H = length_m, height_m
    posts = math.ceil(L / post_spacing_m) + 1
    bury = 0.9 if H > 1.2 else 0.6
    rails = 3 if H > 1.2 else 2
    hole = math.pi * 0.15 ** 2 * bury - 0.089 * 0.089 * bury
    return [
        _row("Posts 4x4 (89x89)", posts * (H + bury) * 0.089 * 0.089, "m3", "softwood_lumber",
             f"{posts} posts at {post_spacing_m:g} m, {H:g} m above ground + {bury:g} m buried", group=group),
        _row("Rails 2x4 (38x89)", rails * L * 0.038 * 0.089, "m3", "softwood_lumber",
             f"{rails} rails along {L:g} m", group=group),
        _row("Fence boards 1x6 (19x140)", L * H * 0.019, "m3", "softwood_lumber",
             f"boards edge to edge over {L:g} x {H:g} m", group=group),
        _row("Concrete around posts", posts * hole, "m3", "concrete",
             f"{posts} holes 300 mm round x {bury:g} m, less the post", group=group, strength_mpa=25, air=False),
    ]


def wall(length_m, height_m, thickness_mm=200, footing_width_mm=500, footing_depth_mm=150, rebar=True,
         group="Concrete wall"):
    """Cast-in-place concrete wall on a strip footing (retaining or foundation wall)."""
    L, H, T = length_m, height_m, thickness_mm / 1000
    rows = [
        _row(f"Concrete wall {thickness_mm:g} mm", L * H * T, "m3", "concrete",
             f"{L:g} m x {H:g} m x {thickness_mm:g} mm, 32 MPa with air (exposed to freeze-thaw)", group=group,
             strength_mpa=32, air=True),
        _row("Concrete footing", L * footing_width_mm / 1000 * footing_depth_mm / 1000, "m3", "concrete",
             f"{L:g} m x {footing_width_mm:g} x {footing_depth_mm:g} mm strip footing, 25 MPa no air (below frost)",
             group=group, strength_mpa=25, air=False),
    ]
    if rebar:
        vert = (math.ceil(L / 0.4) + 1) * H
        horiz = (math.ceil(H / 0.4) + 1) * L
        rows.append(_row("Rebar 15M at 400 mm each way", vert + horiz, "m", "rebar",
                         f"{vert + horiz:,.0f} m of 15M bar (1.570 kg/m, CSA G30.18), one 400 mm grid",
                         group=group))
    return rows


TEMPLATES = {
    "deck": {
        "label": "Wood deck",
        "fn": deck,
        "params": [
            {"key": "length_m", "label": "Length along the house", "unit": "m", "default": 4.8},
            {"key": "width_m", "label": "Width out from the house", "unit": "m", "default": 3.6},
            {"key": "height_m", "label": "Height above ground", "unit": "m", "default": 0.6},
        ],
    },
    "slab": {
        "label": "Concrete slab (patio, driveway, garage floor)",
        "fn": slab,
        "params": [
            {"key": "length_m", "label": "Length", "unit": "m", "default": 6.0},
            {"key": "width_m", "label": "Width", "unit": "m", "default": 6.0},
            {"key": "thickness_mm", "label": "Slab thickness", "unit": "mm", "default": 100},
            {"key": "gravel_mm", "label": "Gravel base", "unit": "mm", "default": 150},
        ],
    },
    "fence": {
        "label": "Wood fence",
        "fn": fence,
        "params": [
            {"key": "length_m", "label": "Length", "unit": "m", "default": 30.0},
            {"key": "height_m", "label": "Height", "unit": "m", "default": 1.8},
        ],
    },
    "wall": {
        "label": "Concrete wall (retaining or foundation)",
        "fn": wall,
        "params": [
            {"key": "length_m", "label": "Length", "unit": "m", "default": 10.0},
            {"key": "height_m", "label": "Height", "unit": "m", "default": 1.2},
            {"key": "thickness_mm", "label": "Wall thickness", "unit": "mm", "default": 200},
        ],
    },
}


def template_rows(template_id, params):
    """Rows for one template, or raise Gap."""
    t = TEMPLATES.get(template_id)
    if t is None:
        raise Gap(f"no template called {template_id}", "pick deck, slab, fence or wall")
    args = {}
    for p in t["params"]:
        v = num((params or {}).get(p["key"], p["default"]))
        if v is None:
            v = p["default"]
        if v <= 0 or v > 1000:
            raise Gap(f"{p['label']} must be above 0 and at most 1000 {p['unit']}", f"fix {p['label']}")
        args[p["key"]] = v
    return t["fn"](**args)


def templates():
    return [{"id": k, "label": t["label"], "params": t["params"]} for k, t in TEMPLATES.items()]
