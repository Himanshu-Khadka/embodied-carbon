"""Drawing sets not made the CMHC way: Toronto's pre-approved garden and
laneway suites (get them with scripts/get_public_sets.py). Skipped when the
files aren't in data/raw/public.

Reference floor areas come from the overall dimensions written on the plans
(see data/reference/scorecard.csv)."""

from pathlib import Path

import pymupdf
import pytest

from embodied_carbon.concrete import scale_from_dimensions
from embodied_carbon.fonts import readable
from embodied_carbon.intake import floor_plans, index_sheets, plan_views
from embodied_carbon.walls import wall_takeoff

PUBLIC = Path(__file__).resolve().parents[1] / "data/raw/public"

pytestmark = pytest.mark.slow


def public(name):
    path = PUBLIC / name
    if not path.exists():
        pytest.skip(f"{name} not downloaded (scripts/get_public_sets.py)")
    return readable(path)


def test_title_blocks_without_cmhc_labels():
    sheets = index_sheets(public("toronto/9671-G2H-0.pdf"))
    titles = {s["sheet_no"]: s["title"] for s in sheets}
    assert titles["A2"] == "FOUNDATION PLAN"
    assert titles["A3"] == "FLOOR PLAN"
    assert titles["A4"] == "ROOF PLAN"


def test_title_over_two_lines():
    sheets = index_sheets(public("toronto/9659-GSH-0.pdf"))
    titles = {s["sheet_no"]: s["title"] for s in sheets}
    assert titles["A2"] == "FOUNDATION, FLOOR AND ROOF PLANS"


def test_plan_views_from_title():
    assert plan_views("FOUNDATION, FLOOR AND ROOF PLANS") == [
        "FOUNDATION PLAN", "FLOOR PLAN", "ROOF PLAN"]
    assert plan_views("FLOOR PLANS") == []


def test_garbled_font_and_numbered_sheets():
    # Portland: text in a font with a broken glyph map, sheets 01, 02...
    sheets = index_sheets(public("portland/adu-gable-roof-slab-grade-foundation.pdf"))
    titles = {s["sheet_no"]: s["title"] for s in sheets}
    assert titles["02"] == "FLOOR PLAN"


def test_scale_from_dimension_lines():
    path = public("toronto/9671-G2H-0.pdf")
    page = pymupdf.open(path)[3]  # A3 floor plan, no scale printed as text
    assert scale_from_dimensions(page) == 48  # 1/4" = 1'-0"


def test_ground_plan_called_just_floor_plan():
    plans = floor_plans(public("toronto/95ac-L2H-0.pdf"))
    assert [view for _, _, view in plans] == ["FLOOR PLAN", "SECOND FLOOR PLAN"]


@pytest.mark.parametrize(
    "name, area_m2",
    [
        ("toronto/9671-G2H-0.pdf", 53.5),  # 36' x 16'
        ("toronto/9602-LSH-0.pdf", 58.8),  # 9982 x 5893
        ("toronto/95ac-L2H-0.pdf", 108.2),  # two storeys
        ("toronto/9659-GSH-0.pdf", 23.8),  # 16' x 16', three plans on one sheet
        # walls drawn as hatching, sheets not to scale: 24' x 24'
        ("portland/adu-gable-roof-slab-grade-foundation.pdf", 53.5),
        ("portland/adu-shed-roof-post-and-beam-foundation.pdf", 53.5),
    ],
)
def test_floor_area_matches_written_dimensions(name, area_m2):
    walls = wall_takeoff(public(name))
    measured = sum(s["floor_area_m2"] for s in walls["storeys"])
    assert measured == pytest.approx(area_m2, rel=0.03)


def test_build_ups_read_from_drawn_notes():
    # Toronto plots its notes as lines; the section's build-ups come by OCR
    pytest.importorskip("rapidocr_onnxruntime")
    from embodied_carbon.callouts import callout_assemblies

    found = callout_assemblies(public("toronto/9659-GSH-0.pdf"))
    wall = [x["material"] for x in found["W1"]["layers"]]
    assert "WOOD STUD FRAMING 38x140 @ 410MM" in wall
    assert "GLASS FIBRE BATT R22 IN CAVITY" in wall
    assert any("ROOF FRAMING 38x286" in x["material"] for x in found["R1"]["layers"])
    assert {"F1", "N1"} <= found.keys()


def test_windows_from_schedule_table_on_plan():
    # Portland: WINDOW SCHEDULE table on the plan sheet, marks in hexagons
    from embodied_carbon.openings import opening_takeoff

    found = opening_takeoff(public("portland/adu-gable-roof-slab-grade-foundation.pdf"))
    counts = {line["tag"]: (line["count"], line["width_mm"], line["height_mm"])
              for line in found["lines"]}
    assert counts == {"A": (1, 914, 914), "B": (3, 1219, 1219),
                      "C": (1, 610, 1219), "D": (1, 914, 305)}
    assert found["window_styles"]["WINDOW C"] == "FIXED"


def test_windows_from_drawn_labels():
    # Toronto: "24x48 / WINDOW" drawn as lines on the plan, read by OCR
    pytest.importorskip("rapidocr_onnxruntime")
    from embodied_carbon.openings import opening_takeoff

    found = opening_takeoff(public("toronto/9659-GSH-0.pdf"))
    assert [(x["tag"], x["count"]) for x in found["lines"]] == [("24x48", 3)]


def test_overhang_note():
    from embodied_carbon.roof import OVERHANG_NOTE

    assert OVERHANG_NOTE.search('4:12 SLOPE 12" TYP OVERHANG UNLESS OTHERWISE NOTED').group(1) == "12"
    assert OVERHANG_NOTE.search('24" OVERHANG').group(1) == "24"


def test_roof_slope_measured_on_the_elevations():
    """Toronto sets draw the slope note as lines: the slope comes from the
    roof edges on the elevations (3:12), shed or gable from their shape."""
    from embodied_carbon.roof import elevation_slope

    for name, form in (("toronto/9671-G2H-0.pdf", "shed"), ("toronto/9602-LSH-0.pdf", "gable"), ("toronto/95ac-L2H-0.pdf", None)):
        path = public(name)
        rise, _, shape, span = elevation_slope(pymupdf.open(path), path)
        assert shape == form
        assert rise == (3.0 if form else 0.0)
    # the studio laneway suite's gable ends are its long (10 m) sides
    path = public("toronto/9602-LSH-0.pdf")
    assert 9.5 < elevation_slope(pymupdf.open(path), path)[3] < 11


def test_rows_of_windows_split_by_their_labels():
    """Three 24x48 windows side by side with thin posts between them (too
    thin to show as wall): three windows, not one wide opening."""
    storey = wall_takeoff(public("toronto/9671-G2H-0.pdf"))["storeys"][0]
    windows = [o for o in storey["openings_pt"] if o["kind"] == "window"]
    assert len(windows) == 3
    assert all(abs(o["height_m"] - 1.219) < 0.01 for o in windows)
