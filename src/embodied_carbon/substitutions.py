"""Material swaps, ranked by kgCO2e saved on this house (Phase 5).

Only swaps this house allows: see swappable().

Swaps that raise the carbon are kept too (listed last), so the user sees
both ways. Each swap also carries the material price change where both
products have a retail price in data/factors/costs.csv (an estimate:
material only, no labour, checked on the date given).

Each swap in data/factors/swaps.csv replaces one material with another
that has its own EPD:

- equal_r: insulation swapped at the same thermal resistance (both
  factors are declared per m2 at RSI 1, so the RSI-m2 count is kept);
- same_qty: same m2 (or m3, kg) of the new product;
- concrete: the same Concrete Alberta EPD table with GUL cement and 20%
  fly ash instead of GU cement.
"""

import csv
from pathlib import Path

from embodied_carbon.concrete import load_factors as load_concrete
from embodied_carbon.envelope import load_factors

SWAPS_CSV = Path(__file__).resolve().parents[2] / "data/factors/swaps.csv"
COSTS_CSV = SWAPS_CSV.with_name("costs.csv")


def load_costs(path=COSTS_CSV):
    with open(path, newline="") as f:
        return {r["material"]: r for r in csv.DictReader(f)}


def units_bought(row, swap, factors):
    """How many priced units (m2 at RSI 1, or m2) the row holds, or None."""
    if swap["basis"] == "equal_r":
        return row["qty"] / float(factors[swap["from"]]["declared_volume_m3"])
    if swap["basis"] == "same_qty" and row["unit"] == "m2":
        return row["qty"]
    return None


# Notes that mean the product was our pick, not the drawings' (ranges.py uses the same list).
OPEN = ("picked", "not named", "PLACEHOLDER", "typical code build-up")
# Replacements that burn: never offered for a layer the drawings call non-combustible.
COMBUSTIBLE = {"vinyl_siding", "cellulose_dense_pack", "fibreglass_batt", "eps_insulation", "xps_insulation"}


def swappable(row, swap):
    """A swap is for this house only where it is allowed and the product is the drawings' own.

    - a layer the drawings call NON-COMBUSTIBLE gets no combustible replacement;
    - a product we picked ourselves (placeholder, not named) is an open choice
      the builder answers, not something to swap away from.
    """
    drawn = row.get("item", "").upper().replace("NON COMBUSTIBLE", "NON-COMBUSTIBLE")
    if swap["to"] in COMBUSTIBLE and "NON-COMBUSTIBLE" in drawn:
        return False
    return not (row.get("status") == "assumed" and any(w in row.get("note", "") for w in OPEN))


def load_swaps(path=SWAPS_CSV):
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def new_kg(row, swap, factors, mixes):
    """kgCO2e of one BoQ row after the swap, or None if it doesn't apply."""
    if swap["basis"] == "concrete":
        if row["material"] != "concrete":
            return None, None
        name = row["factor_key"].replace("GU/HS", "GUL/HSL") + " 20 FA"
        mix = next((m for m in mixes if m["mix"] == name), None)
        if mix is None:
            return None, None
        return row["qty"] * float(mix["gwp_kgco2e_per_m3"]), mix
    if row["material"] != swap["from"]:
        return None, None
    old, new = factors[swap["from"]], factors[swap["to"]]
    if swap["basis"] == "equal_r":
        rsi_m2 = row["qty"] / float(old["declared_volume_m3"])
        return rsi_m2 * float(new["gwp_kgco2e"]), new
    return row["qty"] * float(new["gwp_kgco2e"]), new


def rank_swaps(boq, total_kg):
    """[{label, saved_kg, ...}] best first, carbon raisers last; only swaps
    that apply here. saved_kg < 0 means the swap adds carbon."""
    factors, mixes, costs = load_factors(), load_concrete(), load_costs()
    results = []
    for swap in load_swaps():
        before = after = 0.0
        rows = []
        source = None
        old_price, new_price = costs.get(swap["from"]), costs.get(swap["to"])
        units = 0.0 if old_price and new_price else None
        cost_rows = []  # [BoQ row index, CAD change], so edits can rescale it
        for i, row in enumerate(boq):
            kg, factor = new_kg(row, swap, factors, mixes)
            if kg is None or not swappable(row, swap):
                continue
            before += row["kgco2e"]
            after += kg
            rows.append([i, kg])  # BoQ row index, its kgCO2e after the swap
            source = factor
            n = units_bought(row, swap, factors)
            units = None if n is None or units is None else units + n
            if units is not None:
                cost_rows.append([i, n * (float(new_price["cad"]) - float(old_price["cad"]))])
        if not rows or after == before:
            continue
        cost = None
        if units is not None:
            cost = {
                "before_cad": units * float(old_price["cad"]),
                "after_cad": units * float(new_price["cad"]),
                "change_cad": units * (float(new_price["cad"]) - float(old_price["cad"])),
                "rows": cost_rows,
                "basis": f"material only, no labour; {units:.0f} {old_price['per']}",
                "sources": [
                    f"{p['product']}: ${p['price']} at {p['retailer']} ({p['url']}), "
                    f"checked {p['checked']}" + (f"; {p['note']}" if p["note"] else "")
                    for p in (old_price, new_price)
                ],
            }
        results.append(
            {
                "id": f"{swap['from']}->{swap['to']}",
                "group": swap["from"],  # one swap per original material
                "label": swap["label"],
                "rows": rows,
                "before_kg": before,
                "after_kg": after,
                "saved_kg": before - after,
                "saved_pct": (before - after) / total_kg,
                "direction": "lower" if after < before else "higher",
                "cost": cost,  # None when either product has no price on file
                "note": swap["note"],
                "factor": (
                    f"{source.get('source')}, {source.get('epd_id')}, "
                    f"valid to {source.get('valid_until')}"
                ),
            }
        )
    return sorted(results, key=lambda s: -s["saved_kg"])
