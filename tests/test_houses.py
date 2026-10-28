"""Whole-house checks on the 7 CMHC Alberta drawing sets.

Two kinds of check:
- against the CMHC IFC model where it is a fair answer key (net exterior
  wall area, concrete in the houses whose IFC concrete is modelled right);
- regression: the totals we got on 2026-10-28, so a code change that moves
  them shows up. Update REGRESSION on purpose when a change is meant to.
"""

from functools import cache

import pytest
from conftest import drawings

from embodied_carbon.concrete import concrete_takeoff
from embodied_carbon.envelope import envelope_takeoff
from embodied_carbon.partitions import partition_takeoff
from embodied_carbon.roof import roof_takeoff
from embodied_carbon.walls import wall_takeoff

pytestmark = pytest.mark.slow

HOUSES = {
    # name: (storeys, IFC net wall m2, IFC concrete m3 or None, total kgCO2e)
    "AB_ADU_01": (1, 127, 18.0, 19630),
    "AB_ADU_02": (2, 154, 17.3, 22872),
    "AB_Rowhouse_01": (2, 303, 37.2, 56911),
    "AB_Rowhouse_02": (2, 392, 53.1, 68250),
    "AB_Fourplex_01": (2, 287, None, 44364),  # IFC slab modelled as 454 mm block
    "AB_Fourplex_02": (3, 356, None, 64651),
    "AB_Sixplex": (3, 377, None, 70567),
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
