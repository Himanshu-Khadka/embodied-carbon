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


def test_strapping_size_from_the_carpentry_spec(tmp_path):
    path = pdf_with(
        tmp_path,
        "PROVIDE AND INSTALL WOOD STRAPPING OR FURRING INDICATED ON DRAWINGS. • STRAPPING: SHIMMED "
        "OUT PLUMB, SQUARE AND TRUE TO LINE. USE 19 MM X 64 MM AT 406 MM O.C., UNLESS INDICATED.",
    )
    assert specs.strapping(path) == (64, 406, 1, "USE 19 MM X 64 MM AT 406 MM O.C.")
    assert specs.strapping(pdf_with(tmp_path, "WOOD STRAPPING AS REQUIRED")) is None


def test_exact_words_and_page_of_a_note(tmp_path):
    path = pdf_with(tmp_path, "COVER", "ALL EXTERIOR DOORS TO HAVE INSULATED CORE & WEATHERSTRIPPING.")
    assert specs.read_all(path)["door_core"] == (2, "EXTERIOR DOORS TO HAVE INSULATED CORE")
    assert specs.read_all(path)["left_open"]["pile"] is None


def hatch(page, rect, kind):
    """Fill rect with a grid or with diagonal lines, like a detail hatch."""
    if kind == "grid":
        for x in range(int(rect.x0), int(rect.x1) + 1, 4):
            page.draw_line((x, rect.y0), (x, rect.y1), width=0.3)
        for y in range(int(rect.y0), int(rect.y1) + 1, 4):
            page.draw_line((rect.x0, y), (rect.x1, y), width=0.3)
    else:
        for x in range(int(rect.x0 - rect.height), int(rect.x1), 4):
            a = pymupdf.Point(max(x, rect.x0), rect.y1 - max(rect.x0 - x, 0))
            b = pymupdf.Point(min(x + rect.height, rect.x1), rect.y1 - min(rect.height, rect.x1 - x))
            page.draw_line(a, b, width=0.3)


@pytest.mark.parametrize("drawn, product", [("grid", "xps_insulation"), ("diagonal", "mineral_wool_board")])
def test_below_grade_insulation_read_from_the_hatch(tmp_path, drawn, product):
    doc = pymupdf.open()
    page = doc.new_page(width=1200, height=800)
    page.insert_text((900, 100), "INSULATION LEGEND", fontsize=10)
    for y, kind, name in [(120, "diagonal", "MINERAL WOOL, SEMI-RIGID"), (140, "grid", "EXTRUDED POLYSTYRENE")]:
        hatch(page, pymupdf.Rect(900, y - 8, 980, y + 2), kind)
        page.insert_text((1000, y), name, fontsize=8)
    hatch(page, pymupdf.Rect(200, 300, 240, 600), drawn)  # the insulation in the detail
    page.insert_text((500, 400), "RIGID INSULATION TO TOP OF FOOTING", fontsize=8)
    page.draw_line((494, 397), (470, 397), width=0.5)  # leader: a stub, then into the hatch
    page.draw_line((470, 397), (236, 450), width=0.5)
    path = tmp_path / "detail.pdf"
    doc.save(path)
    names = {"xps_insulation": "EXTRUDED POLYSTYRENE", "mineral_wool_board": "MINERAL WOOL, SEMI-RIGID"}
    assert specs.below_grade_board(str(path)) == (
        product, names[product], 1, "RIGID INSULATION TO TOP OF FOOTING")


def test_no_hatch_reading_without_a_legend(tmp_path):
    assert specs.below_grade_board(pdf_with(tmp_path, "RIGID INSULATION TO TOP OF FOOTING")) is None


def test_dwellings_stated_or_from_unit_labels(tmp_path):
    cover = pdf_with(tmp_path, "BUILDING FOOTPRINT 147.75m2 STOREYS 2 NUMBER OF UNITS 4 UNIT SUMMARY")
    assert specs.dwellings(cover) == {"n": 4, "page": 1, "words": "NUMBER OF UNITS 4"}
    plans = pdf_with(tmp_path, "NOTES FOR UNIT 9", "UNIT 1 KITCHEN UNIT 2 BEDROOM UNIT 3 2 RESIDENTIAL UNIT 89.24")
    assert specs.dwellings(plans, plan_pages=(2,)) == {"n": 3, "page": 2, "words": "UNIT 3"}
    assert specs.dwellings(pdf_with(tmp_path, "MAIN FLOOR PLAN"), plan_pages=(1,)) is None


def test_stated_area_is_the_gross_total_of_the_code_matrix(tmp_path):
    doc = pymupdf.open()
    page = doc.new_page(width=1200, height=800)
    for x, y, text in [
        (100, 100, "BUILDING AREA (m2)"), (300, 100, "TOTAL (m2):"), (300, 112, "147.75"),
        (100, 130, "GROSS AREA (m2)"), (200, 130, "FLOOR LEVEL:"), (300, 130, "TOTAL (m2):"),
        (200, 145, "GROUND FLOOR"), (300, 145, "147.27"),
        (200, 160, "SECOND FLOOR"), (300, 160, "147.75"),
        (200, 175, "TOTAL (m2):"), (300, 175, "295.02"),
    ]:
        page.insert_text((x, y), text, fontsize=8)
    path = tmp_path / "matrix.pdf"
    doc.save(path)
    assert specs.stated_area(str(path)) == {
        "m2": 295.02, "page": 1, "words": "GROSS AREA (m2) TOTAL (m2): 295.02"}
    assert specs.stated_area(pdf_with(tmp_path, "NO AREA TABLE HERE")) is None


NON_COMBUSTIBLE = {
    "title": "EXTERIOR ENVELOPE WALL - NON-COMBUSTIBLE",
    "notes": "STUD CAVITY INSULATION AND RIGID INSULATION TO BE NON COMBUSTIBLE",
    "page": 3,
    "layers": [
        {"thickness_mm": 19, "material": "NON-COMBUSTIBLE LIGHT-WEIGHT CLADDING PLACE HOLDER"},
        {"thickness_mm": 25, "material": "RIGID INSULATION"},
        {"thickness_mm": 16, "material": "NON-COMBUSTIBLE EXTERIOR SHEATHING"},
        {"thickness_mm": 19, "material": "VENTED CAVITY W/ WOOD FURRING"},
    ],
}
FRAME = {"m3": 0.0, "depth": 140}


def lines_of(assembly, reads):
    from embodied_carbon.envelope import assembly_lines

    return {line["layer"]: line for line in assembly_lines("W2", assembly, 100.0, FRAME, None, reads)}


def test_rigid_insulation_follows_what_the_drawings_require():
    reads = {"finishes": {"cladding": None, "roofing": None}, "batt": None,
             "rigid_board": (6, "MINERAL WOOL, SEMI-RIGID")}
    rigid = lines_of(NON_COMBUSTIBLE, reads)["RIGID INSULATION"]
    assert rigid["material"] == "mineral_wool_board" and rigid["status"] == "inferred"
    assert '"RIGID INSULATION TO BE NON COMBUSTIBLE"' in rigid["note"] and "page 6" in rigid["note"]
    assert "ask" not in rigid
    # no such requirement, type not named: XPS is our pick and the row says so
    plain = lines_of(NON_COMBUSTIBLE | {"notes": ""}, reads)["RIGID INSULATION"]
    assert plain["material"] == "xps_insulation" and status(plain["note"]) == "assumed"
    assert plain["ask"]["key"] == "rigid_insulation" and plain["ask"]["default"] == "XPS"
    below = dict(NON_COMBUSTIBLE, layers=[{"thickness_mm": 76, "material": "BELOW GRADE RIGID INSULATION"}])
    assert lines_of(below, reads)["BELOW GRADE RIGID INSULATION"]["ask"]["key"] == "below_grade_insulation"
    in_name = dict(NON_COMBUSTIBLE, notes="", layers=[
        {"thickness_mm": 76, "material": "NON-COMBUSTIBLE RIGID INSULATION 1 (R-12.0)"}])
    line = lines_of(in_name, None)["NON-COMBUSTIBLE RIGID INSULATION 1 (R-12.0)"]  # no legend: product assumed
    assert line["material"] == "mineral_wool_board" and line["ask"]["default"] == "mineral wool board"
    hatch_read = reads | {"below_grade": ("xps_insulation", "EXTRUDED POLYSTYRENE", 8, "RIGID INSULATION TO TOP OF FOOTING")}
    read = lines_of(below, hatch_read)["BELOW GRADE RIGID INSULATION"]
    assert read["status"] == "inferred" and "ask" not in read
    assert '"EXTRUDED POLYSTYRENE"' in read["note"] and "(page 8)" in read["note"]
    named = dict(NON_COMBUSTIBLE, layers=[{"thickness_mm": 38, "material": "RIGID INSULATION - EXTRUDED POLYSTYRENE"}])
    line = lines_of(named, reads)["RIGID INSULATION - EXTRUDED POLYSTYRENE"]
    assert line["material"] == "xps_insulation" and status(line["note"]) == "measured" and "ask" not in line


def test_assumed_layers_say_what_to_ask():
    lines = lines_of(NON_COMBUSTIBLE, None)
    asks = {name: line["ask"] for name, line in lines.items() if "ask" in line}
    assert asks["NON-COMBUSTIBLE LIGHT-WEIGHT CLADDING PLACE HOLDER"] == {
        "key": "cladding", "question": "What is the exterior cladding?",
        "default": "fibre cement", "unit": None}
    assert asks["NON-COMBUSTIBLE EXTERIOR SHEATHING"]["key"] == "sheathing"
    assert asks["VENTED CAVITY W/ WOOD FURRING"] == {
        "key": "furring_spacing_mm", "question": "What is the spacing of the wood furring?",
        "default": 400, "unit": "mm"}
    for line in lines.values():  # an ask and an assumed status always go together
        assert ("ask" in line) == (status(line["note"], line["part"]) == "assumed")


def test_furring_from_the_spec_is_not_assumed():
    reads = {"finishes": {"cladding": None, "roofing": None}, "batt": None,
             "strapping": (64, 406, 21, "USE 19 MM X 64 MM AT 406 MM O.C.")}
    line = lines_of(NON_COMBUSTIBLE, reads)["VENTED CAVITY W/ WOOD FURRING"]
    assert "ask" not in line and status(line["note"], line["part"]) == "inferred"
    assert '"USE 19 MM X 64 MM AT 406 MM O.C."' in line["note"] and "page 21" in line["note"]
    assert line["volume_m3"] == pytest.approx(100 * 0.019 * 64 / 406)


def test_door_note_quotes_the_drawing():
    from embodied_carbon.envelope import opening_lines

    openings = {"lines": [{"kind": "exterior door", "type": "DOOR TYPE A", "tag": "DA01", "count": 2,
                           "area_m2": 4.5}],
                "window_styles": {}, "door_types": {"DOOR TYPE A": "EXTERIOR SOLID PANEL"}, "glazing": None}
    (line,) = opening_lines(openings, {"door_core": (4, "EXTERIOR DOORS TO HAVE INSULATED CORE")})
    assert line["note"] == ('"EXTERIOR DOORS TO HAVE INSULATED CORE" (page 4); '
                            "door material NOT ON DRAWINGS: steel assumed")
    assert line["ask"]["key"] == "exterior_door"
