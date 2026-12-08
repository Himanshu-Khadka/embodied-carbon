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


def test_halftone_repeat_unit_walls_are_read():
    # Unit 1 in black, a repeat unit in the same pen in grey; a grey section
    # line and thin grey furniture are not walls
    import pymupdf
    from shapely.geometry import box

    from embodied_carbon.partitions import face_lines

    page = pymupdf.open().new_page(width=600, height=400)

    def line(a, b, grey, width=1.42):
        page.draw_line(a, b, color=(grey, grey, grey), width=width)

    for x, grey in ((100, 0.0), (300, 0.67)):  # two faces 7 pt (123 mm) apart
        line((x, 100), (x + 100, 100), grey)
        line((x, 107), (x + 100, 107), grey)
    line((400, 100), (400, 107), 0.67)  # the grey wall's end
    for x in range(50, 550, 40):  # a section line: grey dashes in the wall pen, alone
        line((x, 104), (x + 30, 104), 0.5)
    line((300, 200), (400, 200), 0.67, width=0.51)  # furniture: a thinner pen
    line((300, 207), (400, 207), 0.67, width=0.51)
    lines = face_lines(page, box(0, 0, 600, 400), 17.64)
    assert sorted(lines[True]) == [(100, 100, 200), (100, 300, 400), (107, 100, 200), (107, 300, 400)]
    assert lines[False] == [(400, 100, 107)]


def test_each_stretch_of_a_face_pairs_with_its_nearest_partner():
    # a 5 m party wall face; its other face is broken where a partition joins,
    # and that partition's end (a 100 mm cap) sits nearer than the other face
    from embodied_carbon.partitions import face_gaps, wall_pieces

    lines = {True: [], False: [(0, 0, 500), (23.5, 0, 300), (23.5, 310, 500), (12, 300, 310)]}
    gaps = {round(g): round(m, 2) for g, m in face_gaps(lines, 10).items()}
    assert gaps == {235: 4.9, 120: 0.1}
    long = [p for p in wall_pieces(lines, 10) if round(p[4]) == 235]
    assert [(round(p[2]), round(p[3])) for p in long] == [(0, 300), (310, 500)]


def test_interior_door_from_its_leaf_and_swing():
    # a door drawn open: a thin leaf from the hinge and a quarter-circle swing
    # (here dashed) to where it latches; a shelf (thin box, no swing) is no door
    import math

    import pymupdf

    from embodied_carbon.openings3d import interior_doors

    page = pymupdf.open().new_page(width=600, height=400)
    hinge, r = (200.0, 200.0), 50.0  # 1 pt = 17.64 mm: an 880 mm door
    page.draw_rect(pymupdf.Rect(200, 197.5, 250, 200), width=0.5)  # the leaf, standing open to the east
    for k in range(0, 18, 2):  # the swing, from the leaf's tip round to the north
        a, b = math.radians(5 * k), math.radians(5 * k + 5)
        page.draw_line(
            (hinge[0] + r * math.cos(a), hinge[1] - r * math.sin(a)),
            (hinge[0] + r * math.cos(b), hinge[1] - r * math.sin(b)),
            width=0.5,
        )
    page.draw_rect(pymupdf.Rect(400, 100, 450, 102.5), width=0.5)  # a shelf
    outline = [(0, 0), (600, 0), (600, 400), (0, 400)]
    doors = interior_doors(page, outline, 17.64)
    assert len(doors) == 1
    (hx, hy), (lx, ly) = doors[0]["pt"]
    # within the leaf's own thickness
    assert abs(hx - 200) < 2 and abs(hy - 200) < 2 and abs(lx - 200) < 2 and abs(ly - 150) < 2


def test_stair_run_with_its_up_label():
    import pymupdf

    from embodied_carbon.stairs import plan_stairs

    page = pymupdf.open().new_page(width=600, height=400)
    for k in range(5):  # five tread lines 900 mm long, 260 mm apart (1 pt = 20 mm)
        page.draw_line((200 + 13 * k, 100), (200 + 13 * k, 145), width=0.5)
    page.draw_line((300, 100), (300, 145), width=0.5)  # one line alone is no stair
    page.insert_text((262, 125), "UP", fontsize=6)  # at the east end: the flight rises to the west
    page.insert_text((50, 50), "STAIRS: 14 RISERS @ 200mm", fontsize=6)
    outline = [(0, 0), (600, 0), (600, 400), (0, 400)]
    (run,) = plan_stairs(page, outline, 20.0)
    assert [tuple(round(v) for v in p) for p in run["pt"]] == [(252, 122), (200, 122)]
    assert (run["treads"], run["direction"], run["risers"]) == (5, "up", 14)
    assert run["width_m"] == 0.9 and run["going_m"] == 0.26
