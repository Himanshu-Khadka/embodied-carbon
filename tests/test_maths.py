"""Small checks of the maths. No drawings needed."""

import math

import pytest
from shapely.geometry import LineString, box
from shapely.ops import unary_union

from embodied_carbon.envelope import (
    classify,
    ijoist_m3_per_m,
    line_carbon,
    roof_framing,
    spacing_in,
    truss_framing,
)
from embodied_carbon.walls import close_along_walls, ortho_hull, wall_above_eaves


def face(tag="R1", run=4.0, rise=1.0, length=10.0):
    slope_len = math.hypot(run, rise)
    return {
        "tag": tag,
        "run_m": run,
        "rise_m": rise,
        "length_m": length,
        "plan_area_m2": run * length,
        "area_m2": slope_len * length,
    }


@pytest.mark.parametrize(
    "layer, material, part",
    [
        ("METAL STUD FRAMING (REFER TO STRUCTURAL) C/W", "softwood_lumber", "framing"),
        ("RESILIENT FURRING CHANNELS @ 600MM O/C", "cold_formed_steel", "channel"),
        ("VENTED CAVITY W/ WOOD FURRING", "softwood_lumber", "strapping"),
        ("VENTED CAVITY W/ METAL Z-GIRTS @ 400MM O/C", "cold_formed_steel", "zgirt"),
        ("NON-COMBUSTIBLE EXTERIOR SHEATHING", "glass_mat_gypsum_sheathing", "full"),
        ("GYPSUM BOARD, TYPE X", "gypsum_board_type_x", "full"),
        ("ACOUSTIC BATT IN-FILL INSULATION", "fibreglass_batt", "cavity"),
        ("STUD CAVITY IN-FILL INSULATION", "mineral_wool_batt", "cavity"),
        ("ROOFING PLACEHOLDER", "steel_roofing", "surface"),
        (
            "NON-COMBUSTIBLE LIGHT-WEIGHT CLADDING PLACE HOLDER",
            "fibre_cement_cladding",
            "surface",
        ),
        ("CAST-IN-PLACE CONCRETE SLAB-ON-GRADE", "concrete", None),
        ("FLOOR FINISH", None, None),
        ("ROOF MEMBRANE", None, None),
    ],
)
def test_classify(layer, material, part):
    assert classify(layer) == (material, part)


def test_line_carbon_units():
    assert (
        line_carbon({"unit": "kg", "qty": 500}, {"gwp_kgco2e_per_tonne": "2000"})
        == 1000
    )
    assert line_carbon(
        {"unit": "m", "qty": 10}, {"gwp_kgco2e": "2.15"}
    ) == pytest.approx(21.5)
    assert line_carbon(
        {"unit": "m2", "qty": 10}, {"gwp_kgco2e": "4.9"}
    ) == pytest.approx(49)
    m3 = {"gwp_kgco2e": "1.29", "declared_volume_m3": "0.039"}
    assert line_carbon({"unit": "m3", "qty": 0.039}, m3) == pytest.approx(1.29)


def test_spacing_from_layer_text():
    assert spacing_in("Z-GIRTS @ 400MM O/C", 600) == (400, "")
    spacing, note = spacing_in("RESILIENT FURRING CHANNELS", 600)
    assert spacing == 600 and note == "spacing NOT ON DRAWINGS: 600 mm used"


def test_roof_joists_count_and_length():
    joists, blocking = roof_framing([face(length=4.0)], 235, 400)
    assert joists[1] == 11  # 4 m / 0.4 m + 1
    assert joists[2] == pytest.approx(11 * math.hypot(4, 1))
    assert blocking[1:3] == (2, 8.0)


def test_truss_half_fink():
    # Two faces of one gable (same tag): 6 trusses each at 0.6 m over 3 m.
    faces = [face(length=3.0), face(length=3.0)]
    chords, webs = truss_framing(faces, 600, ["R1", "R1"])
    assert chords[1] == 12
    assert chords[2] == pytest.approx(12 * (math.hypot(4, 1) + 4))
    web = math.hypot(4 / 6, 0.5) + math.hypot(4 / 3, 1)
    assert webs[2] == pytest.approx(12 * web)


def test_mono_truss_gets_end_vertical():
    (_, n, _, _), (_, _, webs, _) = truss_framing([face(length=3.0)], 600, ["R1"])
    assert webs == pytest.approx(
        n * (math.hypot(4 / 6, 0.5) + math.hypot(4 / 3, 1) + 1)
    )


def test_ijoist_section():
    # 302 deep: two 38x63 flanges + 9.5 mm web between them.
    assert ijoist_m3_per_m(302) == pytest.approx((2 * 38 * 63 + 9.5 * 176) / 1e6)


def test_wall_above_eaves():
    gable = [face("R1"), face("R1")]
    assert wall_above_eaves({"faces": gable}) == (8.0, 16.0)  # 2 x run x rise
    mono = [face("R1")]
    assert wall_above_eaves({"faces": mono}) == (4.0 + 10.0, 8.0 + 10.0)


def band(x0, y0, x1, y1, half=0.1):
    return LineString([(x0, y0), (x1, y1)]).buffer(half, cap_style=2, join_style=2)


def test_ortho_hull_keeps_recess_out():
    # U-shaped house: 10 x 10 with a 4 m wide, 5 m deep notch from the top.
    walls = [
        band(0, 0, 10, 0),
        band(0, 0, 0, 10),
        band(10, 0, 10, 10),
        band(0, 10, 3, 10),
        band(7, 10, 10, 10),
        band(3, 10, 3, 5),
        band(7, 10, 7, 5),
        band(3, 5, 7, 5),
    ]
    inside = ortho_hull(unary_union(walls), 0.05)
    # Hull runs to the outer face of the 0.2 m bands: 10.2 x 10.2 minus the
    # notch between the inner faces (3.8 x 5.0).
    assert inside.area == pytest.approx(10.2**2 - 3.8 * 5.0, rel=0.01)
    assert not inside.contains(box(4, 6, 6, 9))


def test_close_along_walls_bridges_door_gap():
    pieces = [band(0, 0, 4, 0), band(5, 0, 9, 0)]  # 1 m door gap
    joined = close_along_walls(pieces, 1.0)
    assert joined.contains(box(4.2, -0.05, 4.8, 0.05))


def test_partition_type_by_thickness():
    from collections import Counter

    from embodied_carbon.partitions import pick_type

    types = {"P1": 121, "P5": 118, "P3": 235, "P4a": 350}
    tags = Counter({"P1": 20, "P5": 1, "P3": 12, "P4a": 7})
    assert pick_type(112, types, tags) == "P1"  # near-tie: the type tagged most
    assert pick_type(240, types, tags) == "P3"
    assert pick_type(360, types, tags) == "P4a"
