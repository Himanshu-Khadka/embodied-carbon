"""Life cycle stages after A1-A3 (EN 15978 modules), from the BoQ.

A4  transport to site: mass x distance x truck factor
A5  construction: material wasted on site (it is made, shipped and thrown
    away) plus site work per m2 of floor
B4  replacements over the study period: parts that wear out before the
    building (roofing, windows, doors, cladding, gypsum) are made again
C1  demolition per m2 of floor
C2  haul to the recycler or landfill
C3/C4 waste processing and disposal (fossil carbon only, like A1-A3)
D   recycling credits: not counted (EN 15978 keeps D apart anyway)

Every rate is in data/factors/lifecycle.csv (per material) and
stage_defaults.csv (per project) with its source. Rows are given carbon per
unit of quantity, so the web app rescales them when a quantity is edited.
"""

import csv
import math
from pathlib import Path

FACTORS_DIR = Path(__file__).resolve().parents[2] / "data/factors"
MODULES = ("A4", "A5", "B4", "C")  # per-row parts; C1 and site work are per m2
# Internal partitions (studwork) are replaced every 30 years: RICS 2nd ed.
CATEGORY_LIFE = {"Interior walls": (30, "RICS 2nd ed.: internal partitions (studwork)")}


def load(folder=FACTORS_DIR):
    with open(folder / "lifecycle.csv", newline="") as f:
        materials = {r["material"]: r for r in csv.DictReader(f)}
    with open(folder / "stage_defaults.csv", newline="") as f:
        defaults = {r["key"]: r for r in csv.DictReader(f)}
    return materials, defaults


def a13_per_unit(row):
    if row.get("kg_per_unit") is not None:
        return float(row["kg_per_unit"])
    return row["kgco2e"] / row["qty"] if row["qty"] else 0.0


def row_stages(row, materials, defaults):
    """kgCO2e per unit of the row's quantity for A4, A5 (waste), B4 and
    C2-C4, or None when the material or its unit has no life cycle data."""
    m = materials.get(row["material"])
    if not m or m["unit"] != row["unit"] or not row["qty"]:
        return None
    def d(k):
        return float(defaults[k]["value"])

    mass = float(m["kg_per_unit"])  # kg per unit of quantity
    truck = d("truck") / 1000  # kgCO2e per kg-km
    a13 = a13_per_unit(row)
    a4 = mass * d(m["transport"]) * truck
    c2 = mass * d("eol_haul") * truck
    burnt = mass * float(m["burn_pct"]) / 100
    landfilled = mass * float(m["landfill_pct"]) / 100
    c34 = burnt * float(m["fossil_co2_per_kg_burnt"] or 0) + landfilled * d("landfill")
    c = c2 + c34
    # wasted material is made, delivered and disposed of (RICS Table 8)
    waste = float(m["waste_pct"]) / 100
    a5 = waste * (a13 + a4 + c)
    life, life_basis = CATEGORY_LIFE.get(
        row.get("category"), (int(m["life_years"]), m["life_basis"])
    )
    period = d("study_period")
    replacements = max(0, math.ceil(period / life) - 1)
    b4 = replacements * (a13 + a4 + a5 + c)
    return {
        "A4": a4,
        "A5": a5,
        "B4": b4,
        "C": c,
        "life_years": life,
        "replacements": replacements,
        "basis": (
            f"{mass:g} kg per {row['unit']} ({m['mass_basis']}); "
            f"{d(m['transport']):g} km by truck; {m['waste_pct']}% site waste "
            f"({m['waste_basis']}); lasts {life} years ({life_basis}); "
            f"end of life {m['recycle_pct']}% recycled, {m['burn_pct']}% burnt, "
            f"{m['landfill_pct']}% landfill ({m['eol_basis']})"
        ),
    }


def life_cycle(boq, floor_area_m2, folder=FACTORS_DIR):
    """Adds "stages" (per unit) to each BoQ row and returns the report's
    stage summary: kgCO2e per module, the rates used and their sources."""
    materials, defaults = load(folder)
    def d(k):
        return float(defaults[k]["value"])

    totals = {k: 0.0 for k in MODULES}
    a13 = 0.0
    missing = []
    for row in boq:
        a13 += row["kgco2e"]
        s = row_stages(row, materials, defaults)
        row["stages"] = s
        if s is None:
            missing.append(row)
            continue
        for k in MODULES:
            totals[k] += s[k] * row["qty"]
    area = floor_area_m2 or 0.0
    site = d("site_work") * area
    demolition = d("demolition") * area
    modules = [
        {"id": "A1-A3", "label": "Materials", "kg": a13},
        {"id": "A4", "label": "Transport to site", "kg": totals["A4"]},
        {"id": "A5", "label": "Construction", "kg": totals["A5"] + site,
         "parts": {"waste": totals["A5"], "site": site}},
        {"id": "B4", "label": f"Replacements over {d('study_period'):.0f} years", "kg": totals["B4"]},
        {"id": "C1-C4", "label": "End of life", "kg": totals["C"] + demolition,
         "parts": {"materials": totals["C"], "demolition": demolition}},
    ]
    not_estimated = sum(r["kgco2e"] for r in missing)
    return {
        "study_period_years": d("study_period"),
        "modules": modules,
        "total_kg": sum(m["kg"] for m in modules),
        "site_kg_per_m2": d("site_work"),
        "demolition_kg_per_m2": d("demolition"),
        # A1-A3 of rows with no life cycle data: their A4-C4 is not counted
        "not_estimated_kg": not_estimated,
        "not_estimated": sorted({r["item"] if r["material"] == "benchmark" else r["material"] for r in missing}),
        "module_d": "not counted: recycling credits are reported apart from A-C (EN 15978) and not estimated here",
        "rates": [
            {"stage": r["stage"], "what": k.replace("_", " "), "value": float(r["value"]),
             "unit": r["unit"], "source": r["source"], "note": r["note"]}
            for k, r in defaults.items()
        ],
    }
