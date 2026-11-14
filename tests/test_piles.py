"""Screw piles by type: sizes, where they came from, and changes to them."""

import math

import pytest

from embodied_carbon import piles
from embodied_carbon.ranges import apply_pile_sizes, apply_profile, carbon_range

PLAN = "FOUNDATION PLAN " + " ".join(["Pf = 85 kN"] * 10 + ["Pf = 140 kN"] * 4 + ["Pf = 30 kN"] * 2)
READ = {"helix_t": (12.7, 12)}


def old_formula(dia, wall, length, helix_mm, helix_t):
    """The one-size sum the engine used before pile types."""
    shaft = math.pi * (dia - wall) / 1000 * wall / 1000 * length * 7850
    helix = math.pi / 4 * ((helix_mm / 1000) ** 2 - (dia / 1000) ** 2) * helix_t / 1000
    return shaft + helix * 7850


def test_mass_matches_the_old_one_size_sum():
    spec = {"od_mm": 219.1, "wall_mm": 8.18, "length_m": 6.0, "helices": 1, "helix_mm": 356, "helix_t_mm": 12.7}
    assert piles.mass_kg(spec) == pytest.approx(old_formula(219.1, 8.18, 6.0, 356, 12.7))
    assert piles.mass_kg(spec | {"helices": 2}) > piles.mass_kg(spec)


def test_types_by_load_band():
    types = piles.types_by_load(piles.loads_of(PLAN))
    assert [(t[0], t[1], t[2], t[3]) for t in types] == [
        ("P1", 2, 30.0, "Pf 0-50 kN"),
        ("P2", 10, 85.0, "Pf 51-100 kN"),
        ("P3", 4, 140.0, "Pf 101-150 kN"),
    ]


def test_types_carry_sizes_and_sources():
    pipes = [(168.3, 7.11), (219.1, 8.18), (273.1, 9.27)]
    types = piles.pile_types(PLAN, READ, pipes=pipes, min_od=200)
    assert sum(t["count"] for t in types) == 16
    t = types[0]
    assert (t["od_mm"], t["wall_mm"]) == (219.1, 8.18)  # smallest pipe at least 200 mm
    assert t["from"]["od_mm"] == "drawings"
    assert t["from"]["helix_t_mm"] == "page 12"
    assert t["from"]["length_m"] == "assumed"
    assert piles.status_of(t) == "assumed"
    note = piles.describe(t)
    assert note.startswith("length 6 m NOT ON DRAWINGS")
    assert "pipe 219.1 x 8.18 mm (drawings)" in note
    # same total as one size for every pile
    one = old_formula(219.1, 8.18, 6.0, 356, 12.7) * 16
    assert sum(t["count"] * t["kg_each"] for t in types) == pytest.approx(one)


def test_standard_pipes_when_no_table():
    types = piles.pile_types(PLAN, {}, min_od=150)
    assert (types[0]["od_mm"], types[0]["wall_mm"]) == (168.3, 7.11)


def test_no_loads_no_schedule_is_a_gap():
    with pytest.raises(ValueError, match="no pile loads"):
        piles.pile_types("FOUNDATION PLAN", {}, min_od=150)


SCHEDULE = (
    "PILE SCHEDULE MARK SHAFT LENGTH HELIX "
    "P1 168.3 X 7.11 6.0 M 1 - 305 HELIX "
    "P2 219.1 X 8.18 7.5 M LONG 2 X 356 MM HELICES"
)


def test_schedule_read():
    assert piles.read_schedule(SCHEDULE) == {
        "P1": {"od_mm": 168.3, "wall_mm": 7.11, "length_m": 6.0, "helices": 1, "helix_mm": 305.0},
        "P2": {"od_mm": 219.1, "wall_mm": 8.18, "length_m": 7.5, "helices": 2, "helix_mm": 356.0},
    }


def test_schedule_types_counted_on_plan():
    plan = "FOUNDATION PLAN " + "P1 " * 9 + "P2 " * 3
    types = piles.pile_types(plan, READ, schedule_page=14, schedule_text=SCHEDULE, min_od=150)
    assert [(t["id"], t["count"], t["length_m"]) for t in types] == [("P1", 9, 6.0), ("P2", 3, 7.5)]
    assert types[1]["from"]["helices"] == "page 14"
    assert piles.status_of(types[1]) == "inferred"  # every size on the drawings


def test_sizes_changed_per_type_and_for_all():
    types = piles.pile_types(PLAN, READ, min_od=200)
    new = piles.apply_sizes(types, {"all": {"length_m": 7.5}, "P3": {"helices": 2, "length_m": 9}})
    assert [t["length_m"] for t in new] == [7.5, 7.5, 9.0]
    assert new[2]["helices"] == 2 and new[2]["from"]["helices"] == "entered"
    assert new[2]["kg_each"] > new[1]["kg_each"]


def test_profile_fills_only_what_drawings_leave_out():
    types = piles.pile_types(PLAN, READ, min_od=200)
    new = piles.apply_sizes(types, {"all": {"od_mm": 273.1, "length_m": 8}}, "profile", only_assumed=True)
    assert new[0]["od_mm"] == 219.1  # drawings set the pipe
    assert new[0]["length_m"] == 8 and new[0]["from"]["length_m"] == "profile"


@pytest.mark.parametrize("bad", [{"P9": {"length_m": 7}}, {"all": {"length_m": 0}}, {"all": {"od_mm": 20, "wall_mm": 12}}])
def test_bad_sizes_refused(bad):
    types = piles.pile_types(PLAN, READ, min_od=200)
    with pytest.raises(ValueError):
        piles.apply_sizes(types, bad)


def report_with_piles():
    types = piles.pile_types(PLAN, READ, min_od=200)
    boq = []
    for t in types:
        kg = t["count"] * t["kg_each"]
        boq.append({"category": "Screw piles", "assembly": "S201", "item": f"pile {t['id']}", "qty": kg,
                    "unit": "kg", "material": "steel_pipe", "kgco2e": kg * 2.0, "status": piles.status_of(t),
                    "note": piles.describe(t), "pile_type": t["id"], "floor": "Foundation"})
    boq.append({"category": "Walls", "assembly": "W1", "item": "studs", "qty": 1, "unit": "m3",
                "material": "lumber", "kgco2e": 5000.0, "status": "measured", "note": "", "floor": "Main"})
    listed = [{k: t[k] for k in ("id", "label", "count", "load_kN", *piles.SIZES, "kg_each", "from")} | {"row": i}
              for i, t in enumerate(types)]
    total = sum(r["kgco2e"] for r in boq)
    return {"boq": boq, "piles": listed, "total_kg": total, "pile_length_m": 6.0, "floor_area_m2": 100.0,
            "by_floor": {"Foundation": 0, "Main": 0}}


def test_entered_sizes_redo_the_totals():
    data = report_with_piles()
    out = apply_pile_sizes(data, {"P2": {"length_m": 9, "helices": 2}})
    p2 = out["boq"][1]
    assert p2["kgco2e"] > data["boq"][1]["kgco2e"]
    assert "length 9 m (entered)" in p2["note"]
    assert out["total_kg"] == pytest.approx(sum(r["kgco2e"] for r in out["boq"]))
    assert out["piles"][1]["length_m"] == 9
    assert out["boq"][0] == data["boq"][0]  # other types untouched


def test_range_uses_each_type():
    data = report_with_piles()
    r = carbon_range(data)
    pile_lines = [x for x in r["lines"] if x["role"] == "pile"]
    assert len(pile_lines) == 3
    # helices do not grow with length, so 9 m is less than 1.5x the 6 m pile
    t = data["piles"][1]
    hi = pile_lines[1]["high"][1] / data["boq"][1]["kgco2e"]
    assert 1 < hi < 1.5
    assert hi == pytest.approx(piles.mass_kg(t | {"length_m": 9}) / t["kg_each"])


def test_profile_pile_length_and_types():
    data = report_with_piles()
    out = apply_profile(data, {"name": "Acme", "pile_length_m": 7.5, "piles": {"P3": {"helices": 2}}})
    assert [t["length_m"] for t in out["piles"]] == [7.5, 7.5, 7.5]
    assert out["piles"][2]["helices"] == 2
    assert out["pile_length_m"] == 7.5
    assert len(out["profile"]["changed"]) == 3


def test_engine_refuses_bad_pile_sizes():
    from fastapi import HTTPException

    from embodied_carbon.web import with_profile

    data = report_with_piles()
    out = with_profile(data, "", '{"P1": {"length_m": 8}}')
    assert out["piles"][0]["length_m"] == 8
    with pytest.raises(HTTPException) as e:
        with_profile(data, "", '{"P7": {"length_m": 8}}')
    assert e.value.status_code == 400 and "no pile type P7" in e.value.detail
