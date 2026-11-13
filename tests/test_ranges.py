"""Low/high range and builder spec profiles."""

import pytest

from embodied_carbon.envelope import load_factors
from embodied_carbon.ranges import apply_profile, carbon_range, role_of


def row(material, kg, status="assumed", note="", category="Exterior walls", qty=10.0):
    return {"category": category, "item": material, "material": material,
            "factor_key": material, "kgco2e": kg, "qty": qty, "status": status,
            "note": note, "floor": "Ground", "unit": "m2"}


def report(*rows, pile=6.0):
    return {"boq": list(rows), "total_kg": sum(r["kgco2e"] for r in rows),
            "pile_length_m": pile, "floor_area_m2": 100.0,
            "by_floor": {"Ground": 0.0}}


CLADDING = row("fibre_cement_cladding", 490.0, note="PLACEHOLDER on drawings: fibre cement picked")
NAMED = row("steel_roofing", 900.0, note="steel sheet siding: steel roofing EPD used (closest product)")
PILE = row("steel_pipe", 1000.0, note="length 6 m NOT ON DRAWINGS; helix 356 mm NOT ON DRAWINGS",
           category="Screw piles")
MEASURED = row("softwood_lumber", 300.0, status="measured")


def test_only_open_choices_get_a_role():
    assert role_of(CLADDING) == "cladding"
    assert role_of(PILE) == "pile"
    assert role_of(NAMED) is None  # the drawings say metal: no range
    assert role_of(MEASURED) is None
    roof = row("steel_roofing", 1, note="PLACEHOLDER on drawings: steel roof", category="Roof")
    assert role_of(roof) == "roofing"


def test_range_names_both_ends():
    data = report(CLADDING, NAMED, PILE, MEASURED)
    r = carbon_range(data)
    f = load_factors()
    vinyl = 490.0 * float(f["vinyl_siding"]["gwp_kgco2e"]) / float(f["fibre_cement_cladding"]["gwp_kgco2e"])
    steel = 490.0 * float(f["steel_roofing"]["gwp_kgco2e"]) / float(f["fibre_cement_cladding"]["gwp_kgco2e"])
    assert r["low_kg"] == pytest.approx(data["total_kg"] - 490 + vinyl - 1000 + 750)
    assert r["high_kg"] == pytest.approx(data["total_kg"] - 490 + steel - 1000 + 1500)
    assert {tuple(x["low"])[0] for x in r["lines"]} == {"vinyl siding", "4.5 m piles"}
    assert r["fixed_kg"] == 900.0  # assumed, but no alternative on file
    assert r["low_kg"] < data["total_kg"] < r["high_kg"]


def test_profile_replaces_only_open_rows():
    data = report(CLADDING, NAMED, PILE, MEASURED)
    out = apply_profile(data, {"name": "Acme Homes", "cladding": "vinyl_siding",
                               "pile_length_m": 7.5})
    clad, named, pile, measured = out["boq"]
    assert clad["material"] == "vinyl_siding" and clad["status"] == "inferred"
    assert "Acme Homes" in clad["note"]
    assert named == NAMED and measured == MEASURED
    assert pile["kgco2e"] == pytest.approx(1250.0)
    assert pile["status"] == "assumed"  # helix still not on the drawings
    assert out["pile_length_m"] == 7.5
    assert out["total_kg"] == pytest.approx(sum(r["kgco2e"] for r in out["boq"]))
    assert out["by_floor"]["Ground"] == pytest.approx(out["total_kg"])
    assert out["profile"]["changed"] == [CLADDING["item"], PILE["item"]]
    assert data["boq"][0] is CLADDING and CLADDING["material"] == "fibre_cement_cladding"


def test_profile_rejects_wrong_product():
    with pytest.raises(ValueError, match="cladding"):
        apply_profile(report(CLADDING), {"cladding": "asphalt_shingles"})


def test_equal_r_profile_keeps_r_value():
    batt = row("fibreglass_batt", 100.0, note="batt type not named: glass fibre batt used", qty=1.0)
    out = apply_profile(report(batt), {"cavity": "cellulose_dense_pack"})
    f = load_factors()
    new = out["boq"][0]
    rsi_m2_before = 1.0 / float(f["fibreglass_batt"]["declared_volume_m3"])
    rsi_m2_after = new["qty"] / float(f["cellulose_dense_pack"]["declared_volume_m3"])
    assert rsi_m2_after == pytest.approx(rsi_m2_before)
    assert new["kgco2e"] == pytest.approx(
        100.0 * float(f["cellulose_dense_pack"]["gwp_kgco2e"]) / float(f["fibreglass_batt"]["gwp_kgco2e"]))
