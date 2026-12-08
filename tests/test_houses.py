"""Whole-house checks on the 7 CMHC Alberta drawing sets.

Two kinds of check:
- against the CMHC IFC model where it is a fair answer key (net exterior
  wall area, concrete in the houses whose IFC concrete is modelled right);
- regression: the totals we got on 2026-12-07, so a code change that moves
  them shows up. Update REGRESSION on purpose when a change is meant to.
- against the drawings themselves: the floor area and dwellings they state,
  and the words the bill rows quote.
"""

from functools import cache

import pytest
from conftest import drawings

from embodied_carbon import specs
from embodied_carbon.concrete import concrete_takeoff
from embodied_carbon.envelope import envelope_takeoff
from embodied_carbon.partitions import partition_takeoff
from embodied_carbon.roof import roof_takeoff
from embodied_carbon.walls import wall_takeoff

pytestmark = pytest.mark.slow

HOUSES = {
    # name: (storeys, IFC net wall m2, IFC concrete m3 or None, total kgCO2e)
    "AB_ADU_01": (1, 127, 18.0, 20064),
    "AB_ADU_02": (2, 154, 17.3, 23404),
    "AB_Rowhouse_01": (2, 303, 37.2, 59390),
    "AB_Rowhouse_02": (2, 392, 53.1, 71473),
    "AB_Fourplex_01": (2, 287, None, 44731),  # IFC slab modelled as 454 mm block
    "AB_Fourplex_02": (3, 356, None, 65848),
    "AB_Sixplex": (3, 377, None, 71744),
}


@cache
def walls(name):
    return wall_takeoff(drawings(name))


@cache
def envelope(name):
    r = envelope_takeoff(drawings(name))
    return r, r["total_kg"]


@pytest.mark.parametrize("name", HOUSES)
def test_storeys_found(name):
    assert len(walls(name)["storeys"]) == HOUSES[name][0]


@pytest.mark.parametrize("name", HOUSES)
def test_net_wall_area_vs_ifc(name):
    # We measure the outside face; IFC sheathing sits a little inside it,
    # and party-wall gable ends are counted (Rowhouse 02 runs ~9% high).
    assert walls(name)["net_area_m2"] == pytest.approx(HOUSES[name][1], rel=0.10)


def test_adu_01_roof_vs_ifc():
    assert roof_takeoff(drawings("AB_ADU_01"))["roof_area_m2"] == pytest.approx(
        76.9, rel=0.02
    )


@pytest.mark.parametrize("name", [n for n, h in HOUSES.items() if h[2]])
def test_concrete_vs_ifc(name):
    # ADU drawings show a grade beam on piles; IFC models a strip footing,
    # so ~10% gaps are expected there.
    m3 = sum(line["volume_m3"] for line in concrete_takeoff(drawings(name))["lines"])
    assert m3 == pytest.approx(HOUSES[name][2], rel=0.15)


@pytest.mark.parametrize("name", HOUSES)
def test_total_regression(name):
    assert envelope(name)[1] == pytest.approx(HOUSES[name][3], rel=0.01)


@pytest.mark.parametrize("name", HOUSES)
def test_every_counted_line_has_a_factor(name):
    r, _ = envelope(name)
    for line in r["lines"]:
        if line["material"]:
            assert line["kgco2e"] >= 0, line
            assert line["material"] in r["factors"]


def test_adu_01_interior_walls_vs_ifc():
    # IFC ADU 01 P1 walls: 10.33 m3 / 0.121 m = 85 m2 gross. IFC walls
    # overlap at corners and run to the vaulted ceiling, so ours sits lower.
    r = partition_takeoff(drawings("AB_ADU_01"), walls("AB_ADU_01"))
    s = r["storeys"][0]
    assert s["lengths_m"]["P1"] * s["height_m"] == pytest.approx(85, rel=0.20)


@pytest.mark.parametrize("name", HOUSES)
def test_boq_adds_up(name):
    r, total = envelope(name)
    categories = {row["category"] for row in r["boq"]}
    assert {"Windows and doors", "Interior walls", "Concrete"} <= categories
    assert 100 < total / r["floor_area_m2"] < 400  # kgCO2e/m2, A1-A3


STATED = {  # name: (GROSS AREA total in the A010 code matrix, NUMBER OF UNITS on the cover sheet)
    "AB_ADU_01": (72.87, 1),
    "AB_ADU_02": (127.64, 1),
    "AB_Rowhouse_01": (295.02, 4),
    "AB_Rowhouse_02": (394.47, 3),
    "AB_Fourplex_01": (305.9, 4),
    "AB_Fourplex_02": (430.64, 4),
    "AB_Sixplex": (492.05, 6),
}


@pytest.mark.parametrize("name", HOUSES)
def test_measured_floor_area_matches_what_the_drawings_state(name):
    stated = specs.stated_area(drawings(name))
    assert (stated["m2"], stated["page"]) == (STATED[name][0], 10)
    assert envelope(name)[0]["floor_area_m2"] == pytest.approx(stated["m2"], rel=0.02)
    assert specs.dwellings(drawings(name))["n"] == STATED[name][1]


@pytest.mark.parametrize("name", HOUSES)
def test_every_assumed_row_says_what_to_ask(name):
    for row in envelope(name)[0]["boq"]:
        assert ("ask" in row) == (row["status"] == "assumed"), row["item"]
        if "ask" in row:
            assert set(row["ask"]) == {"key", "question", "default", "unit"}
            assert any(w in row["note"] for w in ("NOT ON DRAWINGS", "PLACEHOLDER", "not named")), row["note"]


def test_rowhouse_01_rows_quote_the_drawings():
    rows = {}
    for row in envelope("AB_Rowhouse_01")[0]["boq"]:
        rows.setdefault((row["assembly"], row["item"]), row)

    wall = rows["W2", "RIGID INSULATION"]  # A003: "... TO BE NON COMBUSTIBLE"; A006 legend
    assert (wall["material"], wall["status"], wall["pages"]) == ("mineral_wool_board", "inferred", [3, 6])
    below = rows["F1", "BELOW GRADE RIGID INSULATION"]  # hatch on A008 against its legend
    assert (below["material"], below["status"], below["pages"]) == ("xps_insulation", "inferred", [8])
    assert '"EXTRUDED POLYSTYRENE"' in below["note"]
    furring = rows["R1", "VENTED CAVITY W/ WOOD FURRING"]  # S105 carpentry spec
    assert furring["status"] == "inferred" and '"USE 19 MM X 64 MM AT 406 MM O.C." (page 21)' in furring["note"]
    roof = next(row for (tag, item), row in rows.items() if tag == "R1" and "ROOF FRAMING" in item)
    assert roof["status"] == "assumed" and roof["ask"]["key"] == "truss_members"  # was labelled inferred
    bars = rows["S201/S401", "reinforcing bars"]
    assert bars["status"] == "inferred" and 'S201 "2-20M T.&B. CONT"' in bars["note"]
    laps = rows["S201/S401", "reinforcing bar lap splices"]
    assert laps["status"] == "assumed" and laps["qty"] == pytest.approx(119, abs=2)
    assert bars["qty"] + laps["qty"] == pytest.approx(3775, abs=2)  # the rebar total did not move
    pile = next(row for row in rows.values() if row.get("pile_type"))
    assert pile["ask"] == {"key": "pile_length_m", "question": "How long are the screw piles?",
                           "default": 6.0, "unit": "m"}
    assert '"SCREW PILES SHALL BE DESIGNED BY THE PILING CONTRACTOR" (page 17)' in pile["note"]
    door = next(row for row in rows.values() if "DOOR TYPE A" in row["item"])
    assert door["note"].startswith('"EXTERIOR DOORS TO HAVE INSULATED CORE" (page 4)')


def test_report_carries_stated_area_and_dwellings():
    from embodied_carbon.report import VERSION, build_report

    data = build_report(drawings("AB_ADU_01"), "rules")
    assert data["version"] == VERSION == 26
    assert data["area_stated"] == {"m2": 72.87, "page": 10, "words": "GROSS AREA (m2) TOTAL (m2): 72.87"}
    assert data["dwellings"] == {"n": 1, "page": 2, "words": "NUMBER OF UNITS 1"}
    assert all(("ask" in row) == (row["status"] == "assumed") for row in data["boq"])


def test_repeat_units_drawn_in_grey_are_counted():
    # Rowhouse 01 draws Unit 1 in black and Units 2 to 4 in halftone grey.
    # Black only, the main floor read 23.8 m (Unit 1's partitions plus the
    # party walls); with the grey units it is four units' worth.
    r = partition_takeoff(drawings("AB_Rowhouse_01"), walls("AB_Rowhouse_01"))
    main, second = r["storeys"]
    assert main["length_m"] == pytest.approx(35.7, rel=0.05)
    assert second["length_m"] == pytest.approx(74.1, rel=0.05)
    # three party walls about 5.8 m long, each face paired over its whole length
    assert main["lengths_m"]["P3"] == pytest.approx(20.3, rel=0.1)
    assert main["paired_m"] > 0.9 * main["length_m"]


def test_stairs_and_interior_doors_are_read_off_the_plan():
    import pymupdf

    from embodied_carbon.openings3d import interior_doors
    from embodied_carbon.stairs import plan_stairs

    pdf = drawings("AB_Rowhouse_01")
    s = walls("AB_Rowhouse_01")["storeys"][1]  # second floor: four stairs seen from above
    pts = [tuple(p) for p in s["outline_pt"]]
    length_pt = sum(((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5 for a, b in zip(pts, pts[1:]))
    mm_per_pt = s["perimeter_m"] * 1000 / length_pt
    page = pymupdf.open(pdf)[s["page_index"]]
    runs = plan_stairs(page, pts, mm_per_pt)
    long = [x for x in runs if x["treads"] == 6]
    assert len(long) == 4  # one per unit, black or grey
    assert [x["direction"] for x in long].count("down") == 1  # only Unit 1 has its DN label
    assert {x["risers"] for x in runs} == {14}  # "14 RISERS @ 200mm"
    assert all(x["going_m"] == pytest.approx(0.26, abs=0.01) for x in runs)  # "MIN RUN @ 260mm"
    assert len(interior_doors(page, pts, mm_per_pt)) == 13
