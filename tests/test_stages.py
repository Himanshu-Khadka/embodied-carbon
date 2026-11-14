"""Life cycle stages after A1-A3 (stages.py)."""

import csv
import math

import pytest

from embodied_carbon.envelope import load_factors
from embodied_carbon.stages import FACTORS_DIR, life_cycle, load, row_stages


def row(material, qty, kg, unit, category="Exterior walls"):
    return {"category": category, "item": material, "material": material,
            "qty": qty, "unit": unit, "kgco2e": kg}


MATERIALS, DEFAULTS = load()
TRUCK = 0.1284 / 1000  # kgCO2e per kg-km


def test_every_epd_material_has_life_cycle_data():
    have = set(MATERIALS) - {"concrete"}
    assert have == set(load_factors())


def test_rates_add_up_and_have_sources():
    for m in MATERIALS.values():
        shares = float(m["recycle_pct"]) + float(m["burn_pct"]) + float(m["landfill_pct"])
        assert shares == pytest.approx(100), m["material"]
        assert m["transport"] in DEFAULTS
        assert m["mass_basis"] and m["waste_basis"] and m["life_basis"] and m["eol_basis"]
    with open(FACTORS_DIR / "stage_defaults.csv", newline="") as f:
        assert all(r["source"] for r in csv.DictReader(f))


def test_concrete_by_hand():
    s = row_stages(row("concrete", 10.0, 3500.0, "m3", "Concrete"), MATERIALS, DEFAULTS)
    a4 = 2400 * 20 * TRUCK
    c = 2400 * 50 * TRUCK + 2400 * 0.025 * 0.013
    assert s["A4"] == pytest.approx(a4)
    assert s["C"] == pytest.approx(c)
    assert s["A5"] == pytest.approx(0.05 * (350 + a4 + c))
    assert s["B4"] == 0 and s["replacements"] == 0  # lasts the 60 years


def test_roof_is_replaced_once_in_60_years():
    s = row_stages(row("steel_roofing", 100.0, 1090.0, "m2", "Roof"), MATERIALS, DEFAULTS)
    assert s["life_years"] == 30 and s["replacements"] == 1
    assert s["B4"] == pytest.approx(10.9 + s["A4"] + s["A5"] + s["C"])


def test_doors_twice_and_interior_walls_once():
    door = row_stages(row("steel_door", 2.0, 192.0, "m2"), MATERIALS, DEFAULTS)
    assert door["replacements"] == math.ceil(60 / 20) - 1 == 2
    studs = row_stages(row("softwood_lumber", 1.0, 57.0, "m3", "Interior walls"), MATERIALS, DEFAULTS)
    outer = row_stages(row("softwood_lumber", 1.0, 57.0, "m3"), MATERIALS, DEFAULTS)
    assert studs["replacements"] == 1 and outer["replacements"] == 0


def test_burnt_foam_releases_its_fossil_carbon():
    s = row_stages(row("xps_insulation", 1.0, 228.0, "m3"), MATERIALS, DEFAULTS)
    assert s["C"] > 28 * 0.95 * 3.38  # burnt share of 28 kg foam, plus haul


def test_unknown_material_or_unit_is_left_out_not_guessed():
    assert row_stages(row("benchmark", 100.0, 2930.0, "m2"), MATERIALS, DEFAULTS) is None
    assert row_stages(row("softwood_lumber", 5.0, 10.0, "m2"), MATERIALS, DEFAULTS) is None


def test_summary_keeps_a1_a3_and_adds_the_rest():
    boq = [row("concrete", 10.0, 3500.0, "m3", "Concrete"),
           row("steel_roofing", 100.0, 1090.0, "m2", "Roof"),
           row("benchmark", 100.0, 2930.0, "m2")]
    out = life_cycle(boq, 100.0)
    mods = {m["id"]: m for m in out["modules"]}
    assert mods["A1-A3"]["kg"] == pytest.approx(3500 + 1090 + 2930)
    assert mods["A5"]["parts"]["site"] == pytest.approx(40 * 100)
    assert mods["C1-C4"]["parts"]["demolition"] == pytest.approx(3.4 * 100)
    assert out["total_kg"] == pytest.approx(sum(m["kg"] for m in out["modules"]))
    assert out["not_estimated_kg"] == 2930.0
    assert boq[2]["stages"] is None and boq[0]["stages"]["A4"] > 0
    assert all(r["source"] for r in out["rates"])


def test_no_floor_area_still_gives_a_result():
    out = life_cycle([row("concrete", 1.0, 350.0, "m3", "Concrete")], None)
    assert out["total_kg"] > 350
