"""Interior walls (partitions and demising walls).

On each floor plan, every cut wall is drawn as two heavy black lines (the
same stroke as the exterior walls); units that repeat Unit 1 are drawn in
the same pen in grey (halftone) and are counted too. Inside the exterior
outline:

- wall length = total length of those lines / 2 (one line per face);
- wall type = the A003 P-type whose total thickness is closest to the gap
  between the two faces (P1 2x4 = 121 mm, P3 demising = 235 mm, ...).

Height comes from the storey heights found by walls.py; interior door
openings (from the door schedule) are taken off the area.
"""

import re
import sys
from collections import Counter, defaultdict
from collections.abc import Iterator

import pymupdf
from shapely.geometry import LineString

from embodied_carbon.assemblies import parse_assemblies
from embodied_carbon.concrete import PT_TO_MM, view_scale
from embodied_carbon.intake import find_sheet, floor_plans
from embodied_carbon.openings import exterior_door_types, read_schedules
from embodied_carbon.roof import roof_takeoff
from embodied_carbon.wallnet import drawing_segments
from embodied_carbon.walls import BLACK, exterior_outline, wall_stroke, wall_takeoff

INSET_MARGIN_MM = 60  # past the exterior wall's inner face
MIN_PIECE_MM = 50  # shorter bits are hatching or line joins
MAX_GAP_MM = 420  # widest wall we look for (2x6 double-stud demising wall)
HALFTONE = 0.75  # repeat units are drawn in the wall pen in a grey up to this (CMHC: 0.67)
Point2 = tuple[float, float]  # x, y in PDF points


def wall_thickness(assembly):
    """Total thickness of a wall type; in-fill insulation shares the stud depth."""
    return sum(
        layer["thickness_mm"] or 0
        for layer in assembly["layers"]
        if "IN-FILL" not in layer["material"].upper()
    )


def halftone_faces(page: pymupdf.Page, stroke: float, mm_per_pt: float) -> list[tuple[Point2, Point2]]:
    """Wall faces of repeat units: sets draw Unit 1 in black and the units
    like it in the same pen in grey (halftone). Section lines are grey in
    that pen too, but run alone: a wall face has a second face of the same
    grey 60 to 420 mm beside it. Wall ends touching such a face are kept.

    Returns [((x0, y0), (x1, y1))] in PDF points.
    """
    by_grey = defaultdict(list)
    for drawing in page.get_drawings():
        color = drawing.get("color")
        if (
            abs((drawing.get("width") or 0) - stroke) > 0.01
            or not color
            or not BLACK < max(color) <= HALFTONE
            or max(color) - min(color) > 0.05  # coloured lines are mark-ups
        ):
            continue
        for a, b in drawing_segments(drawing):
            if abs(a[1] - b[1]) < 0.5:  # (horizontal, across, start, end)
                seg = (True, a[1], min(a[0], b[0]), max(a[0], b[0]))
            elif abs(a[0] - b[0]) < 0.5:
                seg = (False, a[0], min(a[1], b[1]), max(a[1], b[1]))
            else:
                continue
            by_grey[round(max(color), 2)].append(seg)

    def ends(seg):
        h, c, s0, s1 = seg
        return ((s0, c), (s1, c)) if h else ((c, s0), (c, s1))

    faces = []
    for segs in by_grey.values():
        paired = [
            s
            for s in segs
            if any(
                o[0] == s[0]
                and 60 < abs(o[1] - s[1]) * mm_per_pt < MAX_GAP_MM
                and (min(s[3], o[3]) - max(s[2], o[2])) * mm_per_pt > MIN_PIECE_MM
                for o in segs
            )
        ]
        corners = [p for s in paired for p in ends(s)]
        caps = [
            s
            for s in segs
            if s not in paired
            and (s[3] - s[2]) * mm_per_pt <= MAX_GAP_MM
            and any(abs(p[0] - q[0]) < 1 and abs(p[1] - q[1]) < 1 for p in ends(s) for q in corners)
        ]
        faces += [ends(s) for s in paired + caps]
    return faces


def face_lines(page, inside, mm_per_pt):
    """Heavy axis-aligned wall lines inside the building, clipped to it:
    black, plus the grey ones of repeat units (halftone_faces).

    Returns {True: [(y, x0, x1)] horizontal, False: [(x, y0, y1)] vertical}.
    """
    lines = {True: [], False: []}
    stroke = wall_stroke(page)
    segments = halftone_faces(page, stroke, mm_per_pt)
    for drawing in page.get_drawings():
        color = drawing.get("color")
        if (
            abs((drawing.get("width") or 0) - stroke) > 0.01
            or not color
            or max(color) > BLACK
        ):
            continue
        for item in drawing["items"]:
            if item[0] == "l":
                segments.append(((item[1].x, item[1].y), (item[2].x, item[2].y)))
    for a, b in segments:
        clipped = LineString([a, b]).intersection(inside)
        for part in getattr(clipped, "geoms", [clipped]):
            if part.is_empty or part.geom_type != "LineString":
                continue
            (x0, y0), (x1, y1) = part.coords[0], part.coords[-1]
            if abs(y0 - y1) < 0.5 and abs(x1 - x0) * mm_per_pt > MIN_PIECE_MM:
                lines[True].append((y0, min(x0, x1), max(x0, x1)))
            elif abs(x0 - x1) < 0.5 and abs(y1 - y0) * mm_per_pt > MIN_PIECE_MM:
                lines[False].append((x0, min(y0, y1), max(y0, y1)))
    return lines


def face_pairs(parallel: list[tuple[float, float, float]], mm_per_pt: float) -> Iterator[tuple[float, float, float, float]]:
    """Each stretch of each face line with the nearest parallel line beside
    it on one side: (centre, partner's centre, start, end). A face whose
    other face is broken (where a wall joins it) pairs with every piece."""
    for c, a0, a1 in parallel:
        beside = sorted((c2, b0, b1) for c2, b0, b1 in parallel if 60 < (c2 - c) * mm_per_pt < MAX_GAP_MM)
        free = [(a0, a1)]  # stretches of this face with no partner yet
        for c2, b0, b1 in beside:
            rest = []
            for f0, f1 in free:
                lo, hi = max(f0, b0), min(f1, b1)
                if (hi - lo) * mm_per_pt > MIN_PIECE_MM:
                    yield c, c2, lo, hi
                    rest += [(f0, lo), (hi, f1)]
                else:
                    rest.append((f0, f1))
            free = [(f0, f1) for f0, f1 in rest if f1 > f0]


def face_gaps(lines, mm_per_pt):
    """{gap mm: metres of wall} from each face line and its nearest
    parallel partner on one side."""
    gaps = defaultdict(float)
    for parallel in lines.values():
        for c, c2, lo, hi in face_pairs(parallel, mm_per_pt):
            gaps[(c2 - c) * mm_per_pt] += (hi - lo) * mm_per_pt / 1000
    return gaps


def wall_pieces(lines, mm_per_pt):
    """Each face line paired with its nearest parallel partner (the same
    pairing face_gaps uses), as one wall piece down the middle of the two:
    (horizontal, centre, start, end, gap mm). For the drawing panel."""
    pieces = [
        (horizontal, (c + c2) / 2, lo, hi, (c2 - c) * mm_per_pt)
        for horizontal, parallel in lines.items()
        for c, c2, lo, hi in face_pairs(parallel, mm_per_pt)
    ]
    # one piece per run of wall: join pieces in line that touch or overlap
    pieces.sort(key=lambda p: (p[0], round(p[1]), p[2]))
    joined = []
    for p in pieces:
        q = joined[-1] if joined else None
        if (
            q
            and q[0] == p[0]
            and abs(q[1] - p[1]) * mm_per_pt < 30
            and abs(q[4] - p[4]) < 30
            and p[2] <= q[3] + 1
        ):
            joined[-1] = (q[0], q[1], q[2], max(q[3], p[3]), q[4])
        else:
            joined.append(p)
    return joined


def pick_type(gap, types, tag_counts):
    """Closest P-type by thickness; near-ties go to the type tagged most."""
    ranked = sorted(types, key=lambda t: abs(types[t] - gap))
    best = ranked[0]
    for other in ranked[1:]:
        near = abs(abs(types[other] - gap) - abs(types[best] - gap)) <= 10
        if near and tag_counts[other] > tag_counts[best]:
            best = other
    return best


def vaulted_rise(roof, assemblies):
    """Extra height of top-storey walls under a vaulted ceiling: half the
    rise of the biggest roof face, when its A003 type is VAULTED."""
    main = max(roof["faces"], key=lambda f: f["plan_area_m2"])
    title = assemblies.get(main["tag"], {}).get("title", "").upper()
    return main["rise_m"] / 2 if "VAULTED" in title else 0.0


def partition_takeoff(pdf_path, walls=None, assemblies=None):
    doc = pymupdf.open(pdf_path)
    assemblies = assemblies or parse_assemblies(pdf_path)
    walls = walls or wall_takeoff(pdf_path)
    try:
        extra = vaulted_rise(roof_takeoff(pdf_path), assemblies)
    except ValueError:  # no roof plan: storey heights only
        extra = 0.0
    plans = floor_plans(pdf_path)

    tag_counts = Counter(
        w[4]
        for index, _, _ in plans
        for w in doc[index].get_text("words")
        if re.fullmatch(r"P\d+a?", w[4])
    )
    # Only types actually tagged on the plans can be picked.
    types = {t: wall_thickness(a) for t, a in assemblies.items() if t in tag_counts}
    if not types:  # no P tags on the plans: one typical partition type
        tag = (
            "P"
            if "P" in assemblies
            else next((t for t in assemblies if t.startswith("P")), "P")
        )
        types = {tag: wall_thickness(assemblies[tag]) if tag in assemblies else 114}

    try:
        schedule_page = doc[find_sheet(pdf_path, "OPENINGS SCHEDULE")[0]]
        schedule = read_schedules(schedule_page)
        exterior = exterior_door_types(schedule_page)
    except ValueError:  # no door schedule: interior doors not taken off
        schedule, exterior = {}, set()

    heights = [s["height_m"] for s in walls["storeys"]]
    storeys = []
    for k, (index, title, view) in enumerate(plans):
        page = doc[index]
        mm_per_pt = PT_TO_MM * view_scale(page, view)
        # The outline is the outside face; step in by the exterior wall's
        # own thickness so its inner face isn't taken for an interior wall.
        wall_type = walls["storeys"][k]["wall_type"]
        inset = (
            wall_thickness(assemblies[wall_type]) if wall_type in assemblies else 300
        ) + INSET_MARGIN_MM
        inside = exterior_outline(page, mm_per_pt).buffer(-inset / mm_per_pt)
        lines = face_lines(page, inside, mm_per_pt)
        total = sum(
            (a1 - a0) * mm_per_pt / 1000
            for side in lines.values()
            for _, a0, a1 in side
        )
        gaps = face_gaps(lines, mm_per_pt)
        pieces = [
            p + (pick_type(p[4], types, tag_counts),)
            for p in wall_pieces(lines, mm_per_pt)
        ]
        paired = sum(gaps.values())
        by_type = defaultdict(float)
        for gap, metres in gaps.items():
            by_type[pick_type(gap, types, tag_counts)] += metres
        # Faces with no partner in range (wall ends, short stubs): give them
        # to the types in the same proportion as the paired walls.
        length = total / 2
        share = {t: m / paired for t, m in by_type.items()} if paired else {}

        height, source = heights[k], "storey height (walls.py)"
        if k == len(plans) - 1 and extra and height >= 1.0:
            height += extra
            source += f" + {extra:.2f} m (half the rise of the vaulted roof)"
        if height < 1.0:
            height = max(heights)
            source = (
                "NOT ON DRAWINGS: storey sits in the roof, tallest storey height used"
            )

        doors = Counter(
            w[4]
            for w in page.get_text("words")
            if w[4] in schedule and w[4].startswith("D")
        )
        door_m2 = sum(
            n * schedule[tag]["width_mm"] * schedule[tag]["height_mm"] / 1e6
            for tag, n in doors.items()
            if schedule[tag]["type"] not in exterior
        )
        storeys.append(
            {
                "plan": f"page {index + 1} ({title})",
                "page_index": index,
                "faces_pt": lines,
                # (horizontal, centre, start, end, gap mm, type) in PDF points
                "pieces_pt": pieces,
                "mm_per_pt": mm_per_pt,
                "floor": view.split()[0],
                "length_m": length,
                "lengths_m": {t: length * s for t, s in share.items()},
                "paired_m": paired,
                "height_m": height,
                "height_source": source,
                "door_m2": door_m2,
            }
        )
    doc.close()

    areas = defaultdict(float)
    lengths = defaultdict(float)
    for s in storeys:
        gross = s["length_m"] * s["height_m"]
        for t, m in s["lengths_m"].items():
            lengths[t] += m
            # Doors come off each type by its share of the length.
            areas[t] += (m * s["height_m"]) - s["door_m2"] * m / s["length_m"]
        s["gross_m2"] = gross
    return {
        "storeys": storeys,
        "thickness_mm": types,
        "lengths_m": dict(lengths),
        "areas_m2": dict(areas),
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.partitions <drawings.pdf>")

    r = partition_takeoff(sys.argv[1])
    print("Wall types tagged on the plans (A003 thickness):")
    for t, mm in sorted(r["thickness_mm"].items()):
        print(f"  {t:<5}{mm:>5.0f} mm")
    print()
    print(
        f"{'floor':<8}{'length m':>9}{'paired m':>9}{'height':>8}{'doors m2':>9}  types"
    )
    for s in r["storeys"]:
        types = ", ".join(f"{t} {m:.1f}" for t, m in sorted(s["lengths_m"].items()))
        print(
            f"{s['floor']:<8}{s['length_m']:>9.1f}{s['paired_m']:>9.1f}"
            f"{s['height_m']:>8.2f}{s['door_m2']:>9.1f}  {types}"
        )
    print()
    for t in sorted(r["areas_m2"]):
        print(
            f"{t:<5}{r['lengths_m'][t]:>7.1f} m  {r['areas_m2'][t]:>7.1f} m2 (net of doors)"
        )
