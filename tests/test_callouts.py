"""Build-ups read from section notes (callouts.py), on OCR-style lines."""

import pymupdf

from embodied_carbon.callouts import build_ups, inches, layer, slab_and_foundation
from embodied_carbon.ocr import clean


def lines(texts, x=880, y=100, step=9.5, height=10):
    return [(t, pymupdf.Rect(x, y + i * step, x + 100, y + i * step + height))
            for i, t in enumerate(texts)]


def test_inches():
    assert inches('5/8" TYPE X') == 5 / 8 * 25.4
    assert inches('1-1/2" X') == 1.5 * 25.4
    assert inches('3" CONCRETE') == 3 * 25.4
    assert inches("NO SIZE") is None


def test_clean_ocr_slips():
    assert clean("-2”×6°@ 16” 0.C.") == '-2"X6"@ 16" O.C.'


def test_wall_note_without_dashes():
    # OCR drops some of the leading dashes; a wrapped cladding line runs on
    found = build_ups(lines([
        "EXTERIOR WALL, TYP.",
        '-5/8" TYPE \'X\' GYPSUM BOARD',
        "VAPOUR BARRIER",
        '2"X6"@ 16" O.C.',
        "R22 BATT INSULATION",
        '-1/2" EXTERIOR SHEATHING',
        "-AIR BARRIER",
        "-METAL SIDING OR FAUX",
        "STONE/BRICK EXTERIOR",
        "CLADDING (SEE ELEVATIONS)",
    ]), page=6)
    wall = found["W1"]
    names = [x["material"] for x in wall["layers"]]
    assert names == [
        "GYPSUM BOARD",
        "WOOD STUD FRAMING 38x140 @ 410MM",
        "GLASS FIBRE BATT R22 IN CAVITY",
        "PLYWOOD SHEATHING (type not named)",
        "METAL SIDING",
    ]
    assert wall["layers"][2]["thickness_mm"] == 140
    assert wall["ocr_page"] == 6


def test_note_ends_at_gap_and_skips_other_columns():
    rows = lines(["ROOF, TYP.", '-1/2" GYPSUM BOARD', '2"X12" ROOF JOISTS @ 24" O.C.'])
    rows.insert(1, ("SMOKE ALARM NOTE IN ANOTHER COLUMN", pymupdf.Rect(400, 105, 700, 115)))
    rows.append(("ROOF EAVE PROTECTION", pymupdf.Rect(880, 140, 980, 150)))
    roof = build_ups(rows, page=6)["R1"]
    assert [x["material"] for x in roof["layers"]] == [
        "GYPSUM BOARD", "ROOF FRAMING 38x286 @ 610MM"]


def test_membranes_left_out():
    assert layer("VAPOUR BARRIER", "EXTERIOR WALL") is None
    assert layer("SHEATHING PAPER", "ROOF") is None


def test_slab_and_foundation_insulation():
    found = slab_and_foundation(lines([
        'FINISH FLOOR OVER 3" CONCRETE BASE',
        "-R10 RIGID INSULATION/VAPOUR BARRIER",
        '4" GRAVEL',
        "CONTINUOUS R10",
        "RICID INSULATION/",
    ]), page=6)
    assert [x["material"] for x in found["F1"]["layers"]] == [
        "RIGID INSULATION UNDER SLAB", "GRANULAR BASE"]
    assert found["N1"]["layers"][0]["thickness_mm"] == 2 * 25.4


def test_run_on_paragraph_note():
    """US sets write the build-up as one run-on note under a heading."""
    from embodied_carbon.callouts import paragraph_build_ups

    rows = ["TYPICAL WALL CONSTRUCTION:",
            "LAP SIDING OVER WATER RESISTIVE",
            'BARRIER 1/2" CDX OR 7/16" OSB',
            'SHEATHING2 X 6 #2 STUDS 16" ON',
            "CENTER INTERMEDIATE FRAMING",
            "(2) 2 X 6 OR 4 X 6 HEADER AT",
            "WINDOW AND DOOR OPENINGS",
            'R-21 INSULATION1/2" GYPSUM BOARD']
    lines = [(t, pymupdf.Rect(100, 100 + 15 * i, 300, 112 + 15 * i)) for i, t in enumerate(rows)]
    w1 = paragraph_build_ups(lines, 8)["W1"]
    assert [(x["material"], round(x["thickness_mm"])) for x in w1["layers"]] == [
        ("LAP SIDING", 8),
        ("PLYWOOD SHEATHING", 13),
        ("WOOD STUD FRAMING 38x140 @ 410MM", 140),
        ("GLASS FIBRE BATT R21 IN CAVITY", 140),
        ("GYPSUM BOARD", 13),
    ]


def test_stacked_fraction_keeps_board_size():
    from embodied_carbon.callouts import layer

    # 1/2" drawn as a stacked fraction reads apart as '2"': a 1/2" board
    assert layer('2" GYPSUM BOARD', "ROOF")["thickness_mm"] == 12.7
    assert layer('5/8" GYPSUM BOARD', "ROOF")["thickness_mm"] == 5 / 8 * 25.4
