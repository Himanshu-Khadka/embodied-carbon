from embodied_carbon.report import outline_edges, plan_walls


def test_outline_sides_join_straight_runs():
    # 10 x 5 box with an extra point half way along the bottom
    pts = [(0, 0), (5, 0), (10, 0), (10, 5), (0, 5), (0, 0)]
    edges = outline_edges(pts, 1.0)
    assert sorted(round(m, 3) for _, _, m in edges) == [5, 5, 10, 10]


def test_plan_walls_lengths():
    pts = [(0, 0), (100, 0), (100, 50), (0, 50), (0, 0)]
    # 1 pt = 100 mm; one interior wall 3 m long, one stub left out
    pieces = [(True, 25, 10, 40, 121, "P1"), (False, 50, 0, 2, 121, "P1")]
    walls = plan_walls(pts, 30.0, "W1", pieces, 100.0)
    ext = [w for w in walls if w["kind"] == "exterior"]
    inner = [w for w in walls if w["kind"] == "interior"]
    assert round(sum(w["length_m"] for w in ext), 3) == 30.0
    assert [round(w["length_m"], 3) for w in inner] == [3.0]
    assert inner[0]["type"] == "P1" and inner[0]["thickness_mm"] == 121


def test_roof_shape_for_the_3d_model():
    from embodied_carbon.report import roof_shape

    assert roof_shape(None) is None
    shape = roof_shape(
        {"rise_per_12": 4.0, "slope": "4:12 gable", "overhang_m": 0.3, "plan_area_m2": 62.6, "faces": []}
    )
    assert shape == {"rise_per_12": 4.0, "slope": "4:12 gable", "overhang_m": 0.3, "plan_area_m2": 62.6, "gable_span_m": None}
