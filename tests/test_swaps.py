"""Swaps: carbon up or down, and the material price change."""

import pytest

from embodied_carbon.envelope import load_factors
from embodied_carbon.substitutions import load_costs, rank_swaps


def row(material, qty, unit):
    f = load_factors()[material]
    per = float(f["gwp_kgco2e"]) / (float(f["declared_volume_m3"]) if unit == "m3" else 1)
    return {"category": "Exterior walls", "item": material, "material": material,
            "factor_key": material, "qty": qty, "unit": unit, "kgco2e": qty * per}


def test_both_directions_listed_lower_first():
    boq = [row("fibreglass_batt", 2.0, "m3"), row("xps_insulation", 1.0, "m3")]
    swaps = rank_swaps(boq, sum(r["kgco2e"] for r in boq))
    ids = [s["id"] for s in swaps]
    assert "fibreglass_batt->mineral_wool_batt" in ids  # adds carbon, still shown
    up = next(s for s in swaps if s["id"] == "fibreglass_batt->mineral_wool_batt")
    assert up["direction"] == "higher" and up["saved_kg"] < 0
    dirs = [s["direction"] for s in swaps]
    assert dirs == sorted(dirs, key=lambda d: d != "lower")  # lower ones first


def test_cost_is_priced_at_equal_r():
    boq = [row("xps_insulation", 0.288, "m3")]  # 10 m2 at RSI 1
    eps = next(s for s in rank_swaps(boq, boq[0]["kgco2e"]) if s["id"] == "xps_insulation->eps_insulation")
    c = load_costs()
    assert eps["cost"]["before_cad"] == pytest.approx(10 * float(c["xps_insulation"]["cad"]))
    assert eps["cost"]["change_cad"] == pytest.approx(10 * (float(c["eps_insulation"]["cad"]) - float(c["xps_insulation"]["cad"])))
    assert eps["cost"]["rows"][0][0] == 0
    assert all("checked" in x for x in eps["cost"]["sources"])


def test_no_price_means_no_cost_not_zero():
    boq = [row("fibre_cement_cladding", 50.0, "m2")]
    vinyl = rank_swaps(boq, boq[0]["kgco2e"])[0]
    assert vinyl["cost"] is None  # no Canadian fibre cement price on file


def test_every_price_has_a_source():
    for p in load_costs().values():
        assert float(p["cad"]) > 0 and p["url"].startswith("https://") and p["checked"]


def test_no_combustible_swap_where_the_drawings_ask_for_non_combustible():
    wall = row("fibre_cement_cladding", 50.0, "m2") | {"item": "NON-COMBUSTIBLE LIGHT-WEIGHT CLADDING", "status": "measured"}
    plain = row("fibre_cement_cladding", 50.0, "m2") | {"item": "FIBRE CEMENT CLADDING", "status": "measured"}
    vinyl = next(s for s in rank_swaps([wall, plain], 1000.0) if s["id"] == "fibre_cement_cladding->vinyl_siding")
    assert [i for i, _ in vinyl["rows"]] == [1]  # only the wall that may burn
    assert not rank_swaps([wall], 1000.0)


def test_no_swap_away_from_a_product_we_picked_ourselves():
    ours = row("steel_roofing", 80.0, "m2") | {"status": "assumed", "note": "PLACEHOLDER on drawings: steel roof (as CMHC 3D model)"}
    assert not rank_swaps([ours], ours["kgco2e"])  # an open choice, asked in the confirm list instead
    named = row("steel_roofing", 80.0, "m2") | {"status": "measured", "note": ""}
    assert [s["id"] for s in rank_swaps([named], named["kgco2e"])] == ["steel_roofing->asphalt_shingles"]

