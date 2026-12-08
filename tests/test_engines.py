"""Per-floor split, page refs and the rules/api engine switch."""

import pytest
from conftest import drawings
from fastapi.testclient import TestClient

from embodied_carbon import api, envelope
from embodied_carbon import report as report_module
from embodied_carbon.floors import split_by_floor, storey_name
from embodied_carbon.web import app

client = TestClient(app)

WALLS = {
    "storeys": [
        {
            "floor": "MAIN",
            "gross_area_m2": 60.0,
            "floor_area_m2": 80.0,
            "page_index": 10,
        },
        {
            "floor": "SECOND",
            "gross_area_m2": 30.0,
            "floor_area_m2": 70.0,
            "page_index": 11,
        },
    ],
    "above_eaves_m2": 10.0,
}
SHEETS = [{"sheet_no": "A003", "page": 3}, {"sheet_no": "A101", "page": 11}]


def row(category, qty=100.0, kg=1000.0, sheets="A003, A101"):
    return {
        "category": category,
        "item": category,
        "qty": qty,
        "kgco2e": kg,
        "status": "measured",
        "sheets": sheets,
    }


def test_storey_names():
    assert storey_name("GROUND") == storey_name("MAIN") == "Main"
    assert storey_name("SECOND") == "Second"


def test_walls_split_by_wall_area_and_keep_total():
    rows, order = split_by_floor([row("Exterior walls")], WALLS, None, SHEETS)
    assert [r["floor"] for r in rows] == ["Main", "Second"]
    assert [r["kgco2e"] for r in rows] == pytest.approx([600.0, 400.0])
    assert sum(r["qty"] for r in rows) == pytest.approx(100.0)
    assert rows[0]["pages"] == [3, 11] and rows[1]["pages"] == [3, 12]
    assert "page 12" in rows[1]["source"]
    assert order == ["Main", "Second"]


def test_other_rows_get_one_floor_with_pages_and_source():
    boq = [row("Concrete"), row("Roof"), row("Windows and doors", sheets="")]
    rows, order = split_by_floor(boq, WALLS, None, SHEETS)
    assert [r["floor"] for r in rows] == ["Foundation", "Roof", "Whole building"]
    assert rows[0]["pages"] == [3, 11] and rows[2]["pages"] == []
    assert all(r["source"] for r in rows)
    assert order == ["Foundation", "Roof", "Whole building"]


def test_no_walls_measured_still_splits():
    rows, _ = split_by_floor([row("Exterior walls")], None, None, SHEETS)
    assert rows[0]["floor"] == "Whole building"


def test_bad_engine_is_refused():
    r = client.post("/api/takeoff?engine=gpt", files={"file": ("x.pdf", b"%PDF-1.4")})
    assert r.status_code == 400


def test_api_without_key_falls_back(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    gaps = []
    assert envelope.use_api("x.pdf", {}, gaps, []) is None
    assert gaps[0]["step"] == "api" and "rules" in gaps[0]["action"]


def schedule_pdf(path):
    import pymupdf

    doc = pymupdf.open()
    doc.new_page()
    doc.new_page()
    doc.new_page()
    doc.new_page().insert_text((50, 50), "W9  WALL TYPE 9:  2x4 studs @ 400 o.c.")
    doc.save(path)
    return str(path)


def api_answer(key, material):
    return {
        "assemblies": [
            {
                "tag": "w9",
                "title": "WALL TYPE 9",
                "page": 4,
                "layers": [{"thickness_mm": 89, "material": material, "key": key}],
            }
        ],
        "layer_keys": [{"text": "ODD FOAM", "key": key}],
        "floor_area_m2": 120.0,
        "floor_area_page": 2,
        "storeys": 2,
        "usage": {"model": "m", "input_tokens": 1, "output_tokens": 1, "cost_usd": 0},
    }


def test_api_answer_fills_missing_build_up(monkeypatch, tmp_path):
    pdf = schedule_pdf(tmp_path / "x.pdf")
    key = min(envelope.KEY_PART)
    answer = api_answer(key, "2X4 STUDS @ 400 O.C.")
    monkeypatch.setattr(api, "available", lambda: True)
    monkeypatch.setattr(api, "read_set", lambda *a, **k: answer)
    monkeypatch.setattr(envelope, "index_sheets", lambda p: [])
    assemblies = {
        "W1": {"title": "W1", "layers": [{"thickness_mm": 50, "material": "ODD FOAM"}]}
    }
    notes, gaps = [], []
    assert envelope.use_api(pdf, assemblies, gaps, notes) is answer
    assert gaps == []
    assert assemblies["W9"]["api_page"] == 4
    assert assemblies["W9"]["layers"][0]["api_key"] == key
    assert assemblies["W1"]["layers"][0]["api_key"] == key
    assert "page 4" in notes[0]


def test_api_answer_not_on_page_is_left_out(monkeypatch, tmp_path):
    pdf = schedule_pdf(tmp_path / "x.pdf")
    answer = api_answer(min(envelope.KEY_PART), "150 MM SPRAY FOAM")
    monkeypatch.setattr(api, "available", lambda: True)
    monkeypatch.setattr(api, "read_set", lambda *a, **k: answer)
    monkeypatch.setattr(envelope, "index_sheets", lambda p: [])
    assemblies, gaps = {}, []
    envelope.use_api(pdf, assemblies, gaps, [])
    assert "W9" not in assemblies
    assert "not found on page 4" in gaps[0]["reason"]


def test_api_error_falls_back(monkeypatch, tmp_path):
    pdf = tmp_path / "x.pdf"
    pdf.write_bytes(b"%PDF")

    def boom(*a, **k):
        raise RuntimeError("rate limited")

    monkeypatch.setattr(api, "available", lambda: True)
    monkeypatch.setattr(api, "read_set", boom)
    monkeypatch.setattr(envelope, "index_sheets", lambda p: [])
    gaps = []
    assert envelope.use_api(str(pdf), {}, gaps, []) is None
    assert "rate limited" in gaps[0]["reason"]


def test_schema_keys_are_enums():
    s = api.schema(["a", "none"])
    layer = s["properties"]["assemblies"]["items"]["properties"]["layers"]["items"]
    assert layer["properties"]["key"]["enum"] == ["a", "none"]


@pytest.mark.slow
def test_floors_add_up_to_total(tmp_path, monkeypatch):
    monkeypatch.setattr(report_module, "CACHE_DIR", tmp_path)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    r = report_module.report(drawings("AB_Rowhouse_01"), use_cache=False)
    assert r["engine"] == "rules" and r["api"] is None
    assert sum(r["by_floor"].values()) == pytest.approx(r["total_kg"], rel=1e-6)
    assert {"Foundation", "Main", "Second", "Roof"} <= set(r["floors"])
    for b in r["boq"]:
        assert b["floor"] in r["floors"] and b["source"], b["item"]
    assert any(b["pages"] for b in r["boq"])
    assert r["ai_reason"]  # says why Claude was or wasn't asked


@pytest.mark.slow
def test_ontario_set_is_read(tmp_path, monkeypatch):
    """ON Sixplex: rotated sheets, dark-grey walls, text stored as glyph
    numbers. Walls, build-ups and windows must come off the drawings."""
    from pathlib import Path

    pdf = Path(__file__).parents[1] / "data/raw/ON/ON_Sixplex.pdf"
    if not pdf.exists():
        pytest.skip("ON Sixplex not in data/raw/ON")
    monkeypatch.setattr(report_module, "CACHE_DIR", tmp_path)
    r = report_module.report(str(pdf), use_cache=False)
    steps = {g["step"] for g in r["gaps"]}
    assert not steps & {"walls", "assemblies", "openings"}
    assert {"Main", "Second", "Third"} <= set(r["floors"])
    # Off the drawings = measured or inferred. This set names no insulation
    # product ("RIGID INSULATION 1"), so those rows are assumed and say so.
    read = sum(b["kgco2e"] for b in r["boq"] if b["status"] != "assumed")
    assert read > 0.4 * r["total_kg"] > 15000
    assert r["area_stated"]["m2"] == pytest.approx(r["floor_area_m2"], rel=0.02)  # 449.8 on A010
    assert r["dwellings"]["n"] == 6
    joists = [b for b in r["boq"] if "I-JOIST" in b["item"]]  # joist schedule on S101
    assert joists and all(b["status"] == "inferred" and '"302 I-JOIST @406"' in b["note"] for b in joists)


def test_vision_mode_sends_sheet_pictures(monkeypatch, tmp_path):
    pdf = schedule_pdf(tmp_path / "x.pdf")
    seen = {}

    def fake_ask(listing, pages, unmatched, keys, images=(), model=None):
        seen.update(images=images, model=model)
        return api_answer(min(envelope.KEY_PART), "2X4 STUDS")

    monkeypatch.setattr(api, "MODE", "vision")
    monkeypatch.setattr(api, "CACHE_DIR", tmp_path / "cache")
    monkeypatch.setattr(api, "ask", fake_ask)
    sheets = [{"page": 4, "sheet_no": "A003", "title": "ASSEMBLIES SCHEDULE"}]
    api.read_set(pdf, sheets, [], ["none"], "abc")
    assert seen["model"] == api.VISION_MODEL
    assert [p for p, _ in seen["images"]] == [4]
    import base64

    assert base64.b64decode(seen["images"][0][1])[:4] == b"\x89PNG"


def test_scanned_page_cannot_be_text_checked(tmp_path):
    import pymupdf

    doc = pymupdf.open()
    doc.new_page()
    doc.save(tmp_path / "scan.pdf")
    assert api.on_page(str(tmp_path / "scan.pdf"), 1, "W1") is None
    assert api.on_page(str(tmp_path / "scan.pdf"), 5, "W1") is False


def test_hybrid_asks_ai_only_for_gaps_it_can_fill():
    gaps = [{"step": "assemblies"}, {"step": "openings"}]
    assert envelope.ai_needed({}, gaps, walls={"storeys": []}) == [
        "no assembly schedule read"
    ]
    odd = {"W1": {"layers": [{"material": "MYSTERY BOARD"}]}}
    assert envelope.ai_needed(odd, [], walls=None) == [
        "1 layer names not recognised",
        "plans not measured",
    ]
    thin = {"W1": {"layers": [{"material": "ROOF MEMBRANE"}]}}
    assert envelope.ai_needed(thin, [], walls={"storeys": []}) == []


@pytest.mark.slow
def test_hybrid_skips_ai_when_rules_read_everything(tmp_path, monkeypatch):
    monkeypatch.setattr(report_module, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(api, "available", lambda: True)
    monkeypatch.setattr(api, "read_set", lambda *a, **k: pytest.fail("AI called"))
    r = report_module.report(drawings("AB_ADU_01"), use_cache=False)
    assert r["engine"] == "rules" and r["api"] is None
    assert r["ai_reason"].startswith("AI not needed")
    assert all(b["by"] == "rules" for b in r["boq"])
