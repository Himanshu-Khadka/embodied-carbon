"""Readers for product names and pile sizes written in the drawing notes."""

import pymupdf
import pytest

from embodied_carbon import specs
from embodied_carbon.envelope import pile_row, read_product, status


def pdf_with(tmp_path, *pages):
    """A small PDF with one page of plain text per argument."""
    doc = pymupdf.open()
    for text in pages:
        page = doc.new_page(width=1200, height=800)
        page.insert_textbox(pymupdf.Rect(20, 20, 1180, 780), text, fontsize=9)
    path = tmp_path / "set.pdf"
    doc.save(path)
    specs.page_texts.cache_clear()
    return str(path)


CMHC_PILE_NOTES = (
    "SCREW PILES SHALL BE DESIGNED BY THE PILING CONTRACTOR FOR THE LOADS "
    "INDICATED ON DRAWINGS. PILES SHALL BE INSTALLED TO MINIMUM DEPTH AS SHOWN "
    "IN THE SHOP DRAWINGS. PROVIDE 4-15M X 1200MM LG. DOWELS AT ALL PILE TO "
    "GRADE BEAM LOCATIONS. HELIX(S) SHALL HAVE A MINIMUM THICKNESS OF 1/2\" "
    "(12.7MM). 4-019MM N. STUDS X 200MM LG. WELDED ALL AROUND TO SCREW PILE."
)


def test_no_pile_size_when_left_to_supplier(tmp_path):
    found = specs.pile_specs(pdf_with(tmp_path, CMHC_PILE_NOTES))
    assert found == {"length": None, "helix": None}


@pytest.mark.parametrize(
    "text, metres",
    [
        ("SCREW PILES: MIN. PILE LENGTH 7.5 M", 7.5),
        ("PILES SHALL BE INSTALLED TO A MINIMUM DEPTH OF 8000MM", 8.0),
        ("PROVIDE 6.0 M LONG SCREW PILES TYP.", 6.0),
        ("HELICAL PILE 219 DIA. X 9 M LONG", 9.0),
        ("PILE EMBEDMENT 20 FT", 6.096),
    ],
)
def test_pile_length_read(tmp_path, text, metres):
    found = specs.pile_specs(pdf_with(tmp_path, "FOUNDATION NOTES", text))
    assert found["length"][0] == pytest.approx(metres)
    assert found["length"][1] == 2  # page it is written on


@pytest.mark.parametrize(
    "text, mm",
    [
        ("SCREW PILE C/W 356MM DIA. HELIX", 356),
        ('SINGLE 14" HELIX', 355.6),
        ("HELIX DIAMETER 406 MM", 406),
    ],
)
def test_helix_read(tmp_path, text, mm):
    found = specs.pile_specs(pdf_with(tmp_path, "SCREW PILE " + text))
    assert found["helix"][0] == pytest.approx(mm)


def test_finishes_named_on_elevations(tmp_path):
    path = pdf_with(
        tmp_path,
        "ASSEMBLIES: LIGHT-WEIGHT CLADDING PLACE HOLDER, ROOFING PLACEHOLDER",
        "ELEVATION NOTES: VINYL SIDING, COLOUR TBD. ASPHALT SHINGLES ON ROOF. "
        "VINYL SIDING AT REAR.",
    )
    assert specs.finishes(path) == {
        "cladding": ("vinyl_siding", 2),
        "roofing": ("asphalt_shingles", 2),
    }


def test_finishes_tie_is_not_a_read(tmp_path):
    path = pdf_with(tmp_path, "VINYL SIDING AT FRONT, FIBRE CEMENT AT REAR")
    assert specs.finishes(path)["cladding"] is None


def test_batt_type_from_single_legend(tmp_path):
    legend = (
        "AIR BARRIER MEMBRANE LEGEND RIGID INSULATION BELOW GRADE RIGID "
        "INSULATION MINERAL WOOL, BATT INSULATION LEGEND"
    )
    assert specs.batt_type(pdf_with(tmp_path, "PLANS", legend)) == (
        "mineral_wool_batt",
        2,
    )


def test_batt_type_two_types_is_not_a_read(tmp_path):
    legend = "MINERAL WOOL BATT GLASS FIBRE BATT INSULATION LEGEND"
    assert specs.batt_type(pdf_with(tmp_path, legend)) is None


def test_window_frame_and_door(tmp_path):
    path = pdf_with(
        tmp_path,
        "ALL WINDOWS TO BE VINYL FRAMED, TRIPLE GLAZED. INSULATED STEEL EXTERIOR DOORS.",
    )
    assert specs.window_frame(path) == ("pvc", 1)
    assert specs.exterior_door(path) == ("steel", 1)


def test_rail_gauge(tmp_path):
    path = pdf_with(tmp_path, "VENTED CAVITY W/ 18 GA METAL Z-GIRTS @ 400MM O/C")
    assert specs.rail_thickness(path, "zgirt") == (1.09, 1)
    assert specs.rail_thickness(path, "channel") is None


READS = {
    "finishes": {"cladding": ("vinyl_siding", 12), "roofing": None},
    "batt": ("mineral_wool_batt", 3),
}


def test_named_product_replaces_placeholder():
    material, note = read_product("19MM CLADDING PLACE HOLDER", "surface", READS)
    assert material == "vinyl_siding"
    assert "page 12" in note
    assert status(note) == "measured"


def test_placeholder_without_a_name_stays_assumed():
    assert read_product("16MM ROOFING PLACEHOLDER", "surface", READS) is None


def test_batt_from_legend_is_not_assumed():
    material, note = read_product("ACOUSTIC BATT IN-FILL INSULATION", "cavity", READS)
    assert material == "mineral_wool_batt"
    assert status(note) == "measured"


def test_pile_rows():
    assumed = {"length_m": 6.0, "length_page": None, "helix_mm": 356, "helix_page": None}
    read = {"length_m": 7.5, "length_page": 21, "helix_mm": 356, "helix_page": 21}
    assert pile_row("steel_pipe", assumed)[0] == "assumed"
    assert pile_row("steel_pipe", read) == (
        "inferred",
        "length 7.5 m (page 21); helix 356 mm (page 21)",
    )
    assert pile_row("steel_plate", assumed)[0] == "inferred"  # sized on S401
