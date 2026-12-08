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
    assert first["swaps"] and first["swaps"][0]["saved_kg"] > 0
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


# ------------------------------------------------- kept drawings
# The PDF is kept when the front end asks (keep=1), so a source link in the
# report can open the page a number came from.


def tiny_pdf(pages=2):
    import pymupdf

    doc = pymupdf.open()
    for _ in range(pages):
        doc.new_page()
    return doc.tobytes()


@pytest.fixture
def kept(tmp_path, monkeypatch):
    """Drawings go to a temp folder and the slow takeoff is replaced."""
    from embodied_carbon import web

    monkeypatch.setattr(web, "DRAWINGS_DIR", tmp_path / "drawings")
    monkeypatch.setattr(web, "report", lambda path, engine="hybrid": {"total_kg": 1.0})
    return tmp_path / "drawings"


def keep(pdf):
    r = client.post("/api/takeoff?keep=1", files={"file": ("set.pdf", pdf)})
    assert r.status_code == 200
    return r.json()["file_sha"]


def test_kept_drawing_opens_again(kept):
    import hashlib

    pdf = tiny_pdf()
    sha = keep(pdf)
    assert sha == hashlib.sha256(pdf).hexdigest()
    got = client.get(f"/api/drawings/{sha}/pdf")
    assert got.status_code == 200 and got.content == pdf
    assert got.headers["content-type"] == "application/pdf"


def test_drawing_is_not_kept_unless_asked(kept):
    r = client.post("/api/takeoff", files={"file": ("set.pdf", tiny_pdf())})
    assert r.status_code == 200 and "file_sha" not in r.json()
    assert not kept.exists() or not list(kept.iterdir())


def test_unreadable_drawing_is_not_kept(kept, monkeypatch):
    from embodied_carbon import web

    def broken(path, engine="hybrid"):
        raise ValueError("no pages")

    monkeypatch.setattr(web, "report", broken)
    r = client.post("/api/takeoff?keep=1", files={"file": ("set.pdf", tiny_pdf())})
    assert r.status_code == 422
    assert not kept.exists() or not list(kept.iterdir())


def test_page_of_kept_drawing_is_a_picture(kept):
    sha = keep(tiny_pdf(pages=2))
    page = client.get(f"/api/drawings/{sha}/page/2")
    assert page.status_code == 200 and page.headers["content-type"] == "image/png"
    assert page.content.startswith(b"\x89PNG")
    assert client.get(f"/api/drawings/{sha}/page/3").status_code == 404
    assert client.get(f"/api/drawings/{sha}/page/0").status_code == 404


def test_deleted_drawing_is_gone(kept):
    sha = keep(tiny_pdf())
    assert client.delete(f"/api/drawings/{sha}").status_code == 200
    assert client.get(f"/api/drawings/{sha}/pdf").status_code == 404
    assert client.delete(f"/api/drawings/{sha}").status_code == 200  # safe to repeat


def test_drawing_is_found_by_hash_only(kept):
    keep(tiny_pdf())
    assert client.get("/api/drawings/..%2F..%2Fetc%2Fpasswd/pdf").status_code == 404
    assert client.get("/api/drawings/abc/pdf").status_code == 404
    assert client.get(f"/api/drawings/{'0' * 64}/pdf").status_code == 404


def test_sample_drawing_opens_by_name(tmp_path, monkeypatch):
    from embodied_carbon import web

    pdf = tmp_path / "S_Drawings.pdf"
    pdf.write_bytes(tiny_pdf(pages=1))
    monkeypatch.setattr(web, "sample_sets", lambda: {"S": pdf})
    assert client.get("/api/samples/S/pdf").content == pdf.read_bytes()
    assert client.get("/api/samples/S/page/1").content.startswith(b"\x89PNG")
    assert client.get("/api/samples/S/page/2").status_code == 404
    assert client.get("/api/samples/nope/pdf").status_code == 404


def test_kept_drawings_are_listed_with_their_age(kept):
    sha = keep(tiny_pdf())
    listed = client.get("/api/drawings").json()
    assert [d["sha"] for d in listed] == [sha]
    assert 0 <= listed[0]["age_s"] < 60


def test_no_kept_drawings_lists_nothing(kept):
    assert client.get("/api/drawings").json() == []


def test_drawing_is_not_kept_when_the_profile_is_refused(kept):
    r = client.post(
        "/api/takeoff?keep=1&profile=not-json", files={"file": ("set.pdf", tiny_pdf())}
    )
    assert r.status_code == 400
    assert not kept.exists() or not list(kept.iterdir())


def test_page_picture_is_capped_on_its_long_side(kept):
    import pymupdf

    from embodied_carbon import web

    doc = pymupdf.open()
    doc.new_page(width=72, height=7200)  # one inch wide, a hundred tall
    sha = keep(doc.tobytes())
    png = client.get(f"/api/drawings/{sha}/page/1").content
    pix = pymupdf.Pixmap(png)
    assert max(pix.width, pix.height) <= web.PAGE_LONG_SIDE_PX


def lettered_pdf():
    import pymupdf

    doc = pymupdf.open()
    page = doc.new_page(width=600, height=400)
    page.insert_text((60, 100), "LIGHT-WEIGHT CLADDING PLACE HOLDER", fontsize=10)
    page.insert_text((300, 300), "W2", fontsize=10)
    page.insert_text((400, 300), "W20", fontsize=10)
    return doc.tobytes()


def test_words_of_a_row_are_found_on_the_page(kept):
    sha = keep(lettered_pdf())
    boxes = client.get(f"/api/drawings/{sha}/find/1", params={"q": "light-weight cladding place holder"}).json()["boxes"]
    assert len(boxes) == 1
    x0, y0, x1, y1 = boxes[0]
    assert 0.09 < x0 < 0.11 and 0.2 < y0 < y1 < 0.27 and x1 > 0.3  # as fractions of the page


def test_tag_is_found_when_the_words_are_not(kept):
    sha = keep(lettered_pdf())
    find = lambda **q: client.get(f"/api/drawings/{sha}/find/1", params=q).json()["boxes"]  # noqa: E731
    assert len(find(q="NO SUCH WORDS", tag="W2")) == 1  # the whole tag only: W20 is another wall type
    assert find(q="NO SUCH WORDS") == [] and find() == []
    assert client.get(f"/api/drawings/{sha}/find/2", params={"q": "W2"}).status_code == 404


def test_ifc_model_is_read_as_a_material_list(monkeypatch):
    from embodied_carbon import ifc

    monkeypatch.setattr(ifc, "report_ifc", lambda path: {"kind": "list", "name": path.stem, "boq": []})
    files = {"file": ("House.ifc", b"ISO-10303-21;", "application/octet-stream")}
    assert client.post("/api/takeoff", files=files).json() == {"kind": "list", "name": "House", "boq": []}
    assert client.post("/api/takeoff", files={"file": ("House.dwg", b"x", "application/octet-stream")}).status_code == 400


def test_region_is_one_of_the_three(kept):
    files = {"file": ("set.pdf", tiny_pdf(), "application/pdf")}
    assert client.post("/api/takeoff?region=MARS", files=files).status_code == 400
    assert client.post("/api/takeoff?region=US", files=files).status_code == 200

