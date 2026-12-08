"""A BIM model (IFC) read into the material list."""

from pathlib import Path

import pytest

from embodied_carbon import ifc

ROWHOUSE = Path(__file__).resolve().parents[1] / "data/raw/AB_Rowhouse_01_Technical_Design_Package/AB_Rowhouse_01_BIM/AB_Rowhouse_01.ifc"


def test_layers_become_rows_and_framing_is_not_solid_wood():
    layers = [("CMHC_Gypsum Board", 0.016), ("CMHC_Wood Framing", 0.140), ("CMHC_Insulation, Rigid", 0.031)]
    rows = ifc.layer_items("W2 EXTERIOR WALL", layers, volume_m3=18.7)  # 100 m2 of a 187 mm wall
    by = {r["description"]: r for r in rows}
    assert by["Gypsum Board"]["qty"] == pytest.approx(100) and by["Gypsum Board"]["thickness_mm"] == pytest.approx(16)
    assert "100.0 m2 x 16 mm" in by["Gypsum Board"]["rule"] and by["Gypsum Board"]["group"] == "W2 EXTERIOR WALL"
    framing = by["Wood Framing"]
    assert framing["qty"] == pytest.approx(100 * ifc.FRAMING_SHARE) and framing["assumed"]  # studs, not a solid slab of wood
    assert "NOT IN THE MODEL" in framing["note"]
    rigid = by["Rigid Insulation"]  # Revit writes "Insulation, Rigid"; a board, never batts
    assert rigid["material"] == "xps_insulation" and rigid["assumed"]


def test_type_name_is_the_group():
    assert ifc.type_name("Basic Wall:W2 -RATED EXTERIOR ENVELOPE WALL:676128") == "W2 -RATED EXTERIOR ENVELOPE WALL"
    assert ifc.type_name("Floor:F1 SLAB") == "F1 SLAB" and ifc.type_name(None) == "Unnamed"


@pytest.mark.slow
@pytest.mark.skipif(not ROWHOUSE.exists(), reason="CMHC model not on this machine")
def test_rowhouse_model_gives_a_report():
    r = ifc.report_ifc(ROWHOUSE)
    assert r["kind"] == "list" and r["name"] == "AB_Rowhouse_01" and r["total_kg"] > 10_000
    concrete = sum(x["qty"] for x in r["boq"] if x["material"] == "concrete")
    assert concrete == pytest.approx(37.2, rel=0.25)  # the drawings' grade beams and slab hold 37.2 m3
    assert any(x["status"] == "assumed" and "NOT IN THE MODEL" in x["note"] for x in r["boq"])
    assert any("Placeholder" in g["lost"] for g in r["gaps"])  # a placeholder finish is never guessed
