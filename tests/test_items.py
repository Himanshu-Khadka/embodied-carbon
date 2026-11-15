"""Material list estimates and templates (items.py)."""

import pytest

from embodied_carbon.envelope import load_factors
from embodied_carbon.items import TEMPLATES, catalogue, estimate, identify, template_rows

F = load_factors()


def one(item):
    d = estimate([item])
    assert len(d["boq"]) == 1, d["gaps"]
    return d["boq"][0]


def test_names_find_the_material():
    assert identify("2x6 SPF joists")[0] == "softwood_lumber"
    assert identify("Windows, vinyl casement")[0] == "pvc_window_casement"
    assert identify("Concrete block wall")[0] == "concrete_block"
    assert identify("W250x33 beam")[0] == "structural_steel"
    assert identify("5/8 drywall")[0] == "gypsum_board_type_x"
    assert identify("Fiberglass batts R20")[0] == "fibreglass_batt"
    assert identify("Steel stud 362S")[0] == "cold_formed_steel"


def test_lumber_by_length_uses_dressed_size():
    r = one({"description": "2x6 joists", "qty": 100, "unit": "m"})
    assert r["qty"] == pytest.approx(100 * 0.038 * 0.140)
    assert r["kgco2e"] == pytest.approx(r["qty"] * 57.0)
    assert r["status"] == "measured"


def test_imperial_units_convert():
    r = one({"description": "gravel", "qty": 10, "unit": "yd3"})
    assert r["qty"] == pytest.approx(7.64555)
    r = one({"description": "OSB 11 mm", "qty": 1000, "unit": "sq ft", "thickness_mm": 11})
    assert r["qty"] == pytest.approx(92.903 * 0.011)
    assert r["kgco2e"] == pytest.approx(r["qty"] * 203)


def test_insulation_by_r_value_keeps_equal_r():
    r = one({"description": "XPS", "qty": 50, "unit": "m2", "r_value": 10})
    rsi_m2 = 50 * 10 * 0.1761
    assert r["kgco2e"] == pytest.approx(rsi_m2 * 6.58)


def test_steel_by_length_needs_a_size():
    r = one({"description": "15M rebar", "qty": 100, "unit": "m"})
    assert r["qty"] == pytest.approx(157.0)
    assert r["kgco2e"] == pytest.approx(0.157 * 854)
    r = one({"description": "W10x22 beam", "qty": 10, "unit": "ft"})
    assert r["qty"] == pytest.approx(10 * 22 * 0.453592)
    d = estimate([{"description": "steel beam", "qty": 10, "unit": "m"}])
    assert not d["boq"] and "size" in d["gaps"][0]["action"]


def test_concrete_strength_picks_the_mix_and_says_so():
    r = one({"description": "25 MPa concrete footings", "qty": 1, "unit": "m3", "air": False})
    assert r["kgco2e"] == pytest.approx(334.88)
    assert r["status"] == "measured"
    r = one({"description": "concrete", "qty": 1, "unit": "m3"})
    assert r["status"] == "assumed" and "strength not given" in r["note"]


def test_unknown_rows_go_to_the_gap_report_never_guessed():
    d = estimate([
        {"description": "asphalt driveway", "qty": 10, "unit": "t"},
        {"description": "widget", "qty": 1, "unit": "each"},
        {"description": "plywood", "qty": 20, "unit": "m2"},  # no thickness
        {"description": "plywood", "qty": "abc", "unit": "m3"},
        {"description": "2x4 studs", "qty": 1, "unit": "m3"},
    ])
    assert len(d["boq"]) == 1
    assert len([g for g in d["gaps"] if g["step"] == "list"]) == 4
    assert all(g["action"] for g in d["gaps"])


def test_existing_rows_are_listed_apart_not_counted():
    d = estimate([
        {"description": "2x6 studs", "qty": 1, "unit": "m3"},
        {"description": "2x6 studs", "qty": 2, "unit": "m3", "existing": True},
    ])
    assert d["total_kg"] == pytest.approx(57.0)
    assert d["reused"]["total_kg"] == pytest.approx(114.0)


def test_result_has_the_report_shape():
    d = estimate([{"description": "XPS", "qty": 20, "unit": "m2", "thickness_mm": 50},
                  {"description": "25 MPa concrete", "qty": 2, "unit": "m3"}], "Garage", 40)
    for key in ("total_kg", "boq", "swaps", "stages", "range", "gaps", "categories", "plans", "sheets"):
        assert key in d
    assert d["kind"] == "list" and d["intensity"] == pytest.approx(d["total_kg"] / 40)
    assert {s["group"] for s in d["swaps"]} >= {"xps_insulation"}
    assert d["stages"]["not_estimated_kg"] == 0


@pytest.mark.parametrize("tid", list(TEMPLATES))
def test_templates_give_counted_rows(tid):
    rows = template_rows(tid, {})
    d = estimate(rows)
    assert len(d["boq"]) == len(rows) and not [g for g in d["gaps"] if g["step"] == "list"]
    assert all(r["status"] == "inferred" and r["note"] for r in d["boq"])


def test_deck_by_hand():
    rows = {r["description"]: r for r in template_rows("deck", {"length_m": 4.8, "width_m": 3.6})}
    assert rows["Joists 2x10 (38x235)"]["qty"] == pytest.approx(13 * 3.6 * 0.038 * 0.235, rel=1e-3)


def test_catalogue_covers_every_factor():
    keys = {m["key"] for m in catalogue()}
    assert keys == set(F) | {"concrete"}


def test_engine_routes():
    from fastapi.testclient import TestClient

    from embodied_carbon.web import app

    c = TestClient(app)
    cat = c.get("/api/items/catalogue").json()
    assert cat["materials"] and {t["id"] for t in cat["templates"]} == set(TEMPLATES)
    rows = c.post("/api/items/template", json={"id": "fence", "params": {"length_m": 12}}).json()["rows"]
    d = c.post("/api/items", json={"name": "Fence", "items": rows}).json()
    assert d["total_kg"] > 0 and d["name"] == "Fence"
    assert c.post("/api/items", json={"items": []}).status_code == 400
    assert c.post("/api/items/template", json={"id": "rocket"}).status_code == 400
