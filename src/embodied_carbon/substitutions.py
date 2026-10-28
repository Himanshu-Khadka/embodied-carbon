"""Lower-carbon swaps, ranked by kgCO2e saved on this house (Phase 5).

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
    """[{label, saved_kg, ...}] best first; only swaps that apply here."""
    factors, mixes = load_factors(), load_concrete()
    results = []
    for swap in load_swaps():
        before = after = 0.0
        rows = []
        source = None
        for i, row in enumerate(boq):
            kg, factor = new_kg(row, swap, factors, mixes)
            if kg is None:
                continue
            before += row["kgco2e"]
            after += kg
            rows.append([i, kg])  # BoQ row index, its kgCO2e after the swap
            source = factor
        if not rows or after >= before:
            continue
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
                "note": swap["note"],
                "factor": (
                    f"{source.get('source')}, {source.get('epd_id')}, "
                    f"valid to {source.get('valid_until')}"
                ),
            }
        )
    return sorted(results, key=lambda s: -s["saved_kg"])
