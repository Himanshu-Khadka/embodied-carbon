"""Swaps, the cached report and the web app."""

import pytest
from conftest import drawings
from fastapi.testclient import TestClient

from embodied_carbon import report as report_module
from embodied_carbon.envelope import load_factors
from embodied_carbon.substitutions import load_swaps, new_kg
from embodied_carbon.web import app


def test_every_swap_has_factors():
    factors = load_factors()
    for swap in load_swaps():
        if swap["basis"] != "concrete":
            assert swap["from"] in factors and swap["to"] in factors, swap


def test_equal_r_swap_keeps_thermal_resistance():
    factors = load_factors()
    swap = {"basis": "equal_r", "from": "xps_insulation", "to": "eps_insulation"}
    old = factors["xps_insulation"]
    row = {
        "material": "xps_insulation",
        "qty": float(old["declared_volume_m3"]),
    }  # 1 RSI-m2
    kg, _ = new_kg(row, swap, factors, [])
    assert kg == pytest.approx(float(factors["eps_insulation"]["gwp_kgco2e"]))


def test_swap_skips_other_materials():
    row = {"material": "steel_roofing", "qty": 10.0}
    assert new_kg(
        row,
        {"basis": "equal_r", "from": "xps_insulation", "to": "eps_insulation"},
        {},
        [],
    ) == (
        None,
        None,
    )


@pytest.mark.slow
def test_report_is_cached(tmp_path, monkeypatch):
    monkeypatch.setattr(report_module, "CACHE_DIR", tmp_path)
    pdf = drawings("AB_ADU_01")
    first = report_module.report(pdf)
    second = report_module.report(pdf)
    assert not first["cached"] and second["cached"]
    assert second["total_kg"] == pytest.approx(first["total_kg"])
    assert first["swaps"] and all(s["saved_kg"] > 0 for s in first["swaps"])
    assert first["plans"][0]["image"].startswith("data:image/png;base64,")


client = TestClient(app)


def test_health():
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["ok"]


def test_token_is_checked(monkeypatch):
    from embodied_carbon import web

    monkeypatch.setattr(web, "TOKEN", "s3cret")
    assert client.get("/api/health").status_code == 401
    ok = client.get("/api/health", headers={"X-Engine-Token": "s3cret"})
    assert ok.status_code == 200


def test_unknown_sample_is_refused():
    assert client.get("/api/samples/..%2F..%2Fetc").status_code == 404


def test_upload_must_be_pdf():
    r = client.post("/api/takeoff", files={"file": ("x.txt", b"hi")})
    assert r.status_code == 400


def test_bad_pdf_gives_reason(tmp_path, monkeypatch):
    monkeypatch.setattr(report_module, "CACHE_DIR", tmp_path)
    r = client.post("/api/takeoff", files={"file": ("x.pdf", b"not a pdf")})
    assert r.status_code == 422 and "could not read" in r.json()["detail"]


@pytest.mark.slow
def test_sample_via_api():
    if "AB_ADU_01" not in client.get("/api/samples").json():
        pytest.skip("drawing sets not in data/raw")
    r = client.get("/api/samples/AB_ADU_01")
    assert r.status_code == 200 and r.json()["total_kg"] > 0


@pytest.mark.slow
def test_missing_sheet_gives_gap_not_crash(tmp_path):
    import pymupdf

    from embodied_carbon.envelope import envelope_takeoff
    from embodied_carbon.intake import find_sheet

    src = drawings("AB_ADU_01")
    doc = pymupdf.open(src)
    doc.delete_page(find_sheet(src, "ASSEMBLIES SCHEDULE")[0])
    pdf = tmp_path / "no_assemblies.pdf"
    doc.save(pdf)
    r = envelope_takeoff(str(pdf))
    assert [g["step"] for g in r["gaps"]] == ["assemblies"]
    assert {"Concrete", "Windows and doors"} <= {row["category"] for row in r["boq"]}


@pytest.mark.slow
def test_every_boq_row_names_its_sheets():
    from embodied_carbon.envelope import envelope_takeoff

    r = envelope_takeoff(drawings("AB_Sixplex"))
    assert r["gaps"] == []
    for row in r["boq"]:
        assert row["sheets"], row["item"]
        assert row["status"] in ("measured", "inferred", "assumed")
    framing = [row for row in r["boq"] if "STUD FRAMING" in row["item"]]
    assert framing and all(row["status"] == "inferred" for row in framing)


@pytest.mark.slow
def test_architectural_sheets_only_still_gives_a_total(tmp_path):
    import pymupdf

    from embodied_carbon.envelope import envelope_takeoff

    src = drawings("AB_ADU_01")
    doc = pymupdf.open(src)
    doc.select(range(19))  # cover + architectural sheets, no structural
    pdf = tmp_path / "arch_only.pdf"
    doc.save(pdf)
    r = envelope_takeoff(str(pdf))
    concrete = [row for row in r["boq"] if row["category"] == "Concrete"]
    assert concrete and all(row["status"] == "assumed" for row in concrete)
    assert r["total_kg"] > 10000


def test_floor_area_from_text():
    import pymupdf

    from embodied_carbon.envelope import text_floor_area

    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((50, 50), "NUMBER OF STOREYS 2")
    page.insert_text((50, 70), "BUILDING FOOTPRINT 78.87 sq. m")
    assert text_floor_area(doc)[0] == pytest.approx(157.74)
    doc = pymupdf.open()
    doc.new_page().insert_text((50, 50), "TOTAL FLOOR AREA: 1,850 SQ FT")
    assert text_floor_area(doc)[0] == pytest.approx(171.87, rel=1e-3)


def test_imperial_scale():
    from embodied_carbon.concrete import scale_in

    assert scale_in('FLOOR PLAN SCALE: 1/4" = 1\'-0"') == 48
    assert scale_in('SCALE 3/16" = 1\'-0"') == 64
    assert scale_in("1 : 50") == 50


@pytest.mark.slow
@pytest.mark.parametrize("name", ["AB_ADU_01", "AB_Fourplex_02"])
def test_swap_rows_point_at_swapped_material(name):
    # Swaps name rows by index in the boq the report sends (split by floor).
    r = report_module.build_report(drawings(name), "rules")
    for swap in r["swaps"]:
        before = 0.0
        for i, _ in swap["rows"]:
            row = r["boq"][i]
            expected = "concrete" if swap["group"] == "concrete" else swap["group"]
            assert row["material"] == expected, (swap["id"], row["item"])
            before += row["kgco2e"]
        assert before == pytest.approx(swap["before_kg"])
