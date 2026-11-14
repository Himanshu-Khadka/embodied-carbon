"""Exterior wall takeoff (Phase 2, steps 2 and 4).

For each storey: outside perimeter (measured on that floor plan) x storey
height (from the level markers on the elevations and sections). On top of
that, the wall above the eaves (gable ends, or the high side of a
mono-pitch roof) from the roof faces on the roof plan. Net area = gross minus windows and
exterior doors on all floors.
"""

import math
import os
import re
import sys
from collections import Counter
from itertools import pairwise

import pymupdf
from shapely import STRtree
from shapely.affinity import translate
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

from embodied_carbon import ocr, wallnet
from embodied_carbon.concrete import PT_TO_MM, dimension_values_mm, view_scale
from embodied_carbon.intake import find_sheet, floor_plans, view_page
from embodied_carbon.openings import opening_takeoff
from embodied_carbon.openings3d import wall_openings
from embodied_carbon.roof import roof_takeoff
from embodied_carbon.wallnet import drawing_segments

WALL_STROKE = 1.42  # cut walls are the heavy black lines on the plans
BAND_MM = 130  # grows each wall line so the two faces of a wall merge
GAP_CLOSE_M = 3.0  # bridges openings up to 6 m (garage doors) along a wall
SCAN_MM = 50  # row/column spacing when tracing the outline
BLACK = 0.2  # darkest colour channel above this is grey (grid lines); some
# CAD exports draw "black" as a very dark grey (0.14, 0.12, 0.13)

FLOOR_LEVELS = ("GROUND FLOOR", "T/O F/F SECOND", "T/O F/F THIRD", "T/O F/F FOURTH")
EAVE_LEVEL = ("U/S ROOF FRAMING",)
TOP_LEVEL = ("TOP OF ROOF", "T/O ROOF", "T/0 ROOF")
DEFAULT_STOREY_M = 2.7  # 2.4 m ceiling + floor depth, when no level markers


# Gap that still counts as the same building when grouping wall pieces
# (doors and windows are closed later; details sit further away).
CLUSTER_MM = 400
SPIKE_MM = 600  # narrower parts of a non-CMHC outline are marks, not building


def wall_stroke(page):
    """Line weight of the cut walls: CMHC sets use 1.42 pt; otherwise the
    heaviest black weight that draws a tenth or more of the black line (walls are the boldest
    long lines on a plan)."""
    lengths = Counter()
    for drawing in page.get_drawings():
        color = drawing.get("color")
        if not color or max(color) > BLACK:
            continue
        width = round(drawing.get("width") or 0, 2)
        for item in drawing["items"]:
            if item[0] == "l":
                lengths[width] += abs(item[2] - item[1])
    if lengths[WALL_STROKE] > 0:
        return WALL_STROKE
    total = sum(lengths.values())
    # weights traced off a scan read about a tenth light (scans.py)
    floor = 0.4 if ocr.from_scan(page) else 0.5
    heavy = [w for w, n in lengths.items() if w >= floor and n > 0.10 * total]
    if not heavy:
        raise ValueError("no heavy wall lines found on the plan")
    return max(heavy)


def stroke_segments(page, stroke):
    """Cut wall lines picked by line weight: black lines of the wall stroke."""
    segments = []
    for drawing in page.get_drawings():
        color = drawing.get("color")
        if (
            abs((drawing.get("width") or 0) - stroke) > 0.01
            or not color
            or max(color) > BLACK  # grey lines of the same weight are grid lines
        ):
            continue
        segments += drawing_segments(drawing)
    return segments


def wallnet_mode():
    """'0' (default: rules only), 'auto' or '1'. See wall_segments."""
    return os.environ.get("EC_WALLNET", "0")


def wall_segments(page, mm_per_pt=None):
    """Cut wall lines on a plan: the line-weight rule (1.42 pt in CMHC sets,
    else the heaviest long black line), or the lines hatching ends on.

    The trained wall model is off unless asked for: it was trained on
    FloorPlanCAD and CubiCasa5K, whose licences don't allow commercial
    use. EC_WALLNET=auto uses it for non-CMHC sets when installed (demos and
    research only), EC_WALLNET=1 forces it, unset or 0 never uses it."""
    mode = wallnet_mode()
    try:
        stroke = wall_stroke(page)
    except ValueError:
        stroke = None
    if mode == "1" or (
        mode == "auto" and stroke != WALL_STROKE and wallnet.available()
    ):
        try:
            return wallnet.wall_segments(page, mm_per_pt)
        except Exception:  # a broken model must not stop the takeoff
            if stroke is None or mode == "1":
                raise
    if stroke is None:
        return hatch_segments(page)
    return stroke_segments(page, stroke)


def hatch_segments(page):
    """Wall lines on plans that show walls by hatching (thin outlines with
    45-degree lines between, e.g. a "2x6 WALL" legend) rather than by a
    heavy line: straight black lines that hatch lines end on. A dimension
    line also has 45-degree ticks, but they cross it in the middle."""
    diagonal, straight = [], []
    for drawing in page.get_drawings():
        color = drawing.get("color")
        if not color or max(color) > BLACK:
            continue
        for a, b in drawing_segments(drawing):
            dx, dy = b[0] - a[0], b[1] - a[1]
            length = math.hypot(dx, dy)
            angle = math.degrees(math.atan2(dy, dx)) % 90
            if 1 < length < 60 and abs(angle - 45) < 5:
                diagonal.append((a, b))
            elif length > 5 and (abs(dx) < 0.1 or abs(dy) < 0.1):
                straight.append(LineString([a, b]))
    if len(diagonal) < 20 or not straight:
        raise ValueError("no heavy or hatched wall lines found on the plan")
    ends = [Point(p) for pair in diagonal for p in pair]
    tree = STRtree(ends)
    found = []
    for line in straight:
        touching = tree.query(line, "dwithin", 1.0)
        if len(touching) >= 3:
            found.append(tuple(line.coords))
    if not found:
        raise ValueError("no heavy or hatched wall lines found on the plan")
    return found


def wall_pieces(page, half_band, mm_per_pt=None):
    """Every cut wall line on a plan, grown into a solid band."""
    return [
        LineString([a, b]).buffer(half_band, cap_style=2, join_style=2)
        for a, b in wall_segments(page, mm_per_pt)
    ]


def close_along_walls(pieces, reach):
    """Join wall pieces across door and window gaps.

    Each piece is stretched only along its own direction, so two pieces of
    the same wall join up, but a recess in the outline (whose sides are
    parallel walls side by side) is never filled in.
    """
    joined = []
    for horizontal in (True, False):
        dx, dy = (reach, 0) if horizontal else (0, reach)
        grown = []
        for p in pieces:
            x0, y0, x1, y1 = p.bounds
            if (x1 - x0 >= y1 - y0) == horizontal:
                grown.append(box(x0 - dx, y0 - dy, x1 + dx, y1 + dy))
        if grown:
            g = unary_union(grown)
            joined.append(translate(g, dx, dy).intersection(translate(g, -dx, -dy)))
    return unary_union(joined + pieces)


def ortho_hull(walls, step):
    """Area enclosed by the walls: inside if walls lie both left and right
    of a point AND both above and below it. Recesses open to one side
    stay outside; gaps in a wall do not matter."""
    parts = list(getattr(walls, "geoms", [walls]))
    tree = STRtree(parts)
    x0, y0, x1, y1 = walls.bounds

    def extent(line):
        hits = [parts[i].intersection(line) for i in tree.query(line)]
        hits = [h for h in hits if not h.is_empty]
        return unary_union(hits).bounds if hits else None

    rows, cols = [], []
    y = y0 + step / 2
    while y < y1:
        hit = extent(LineString([(x0 - 1, y), (x1 + 1, y)]))
        if hit:
            rows.append(box(hit[0], y - step * 0.51, hit[2], y + step * 0.51))
        y += step
    x = x0 + step / 2
    while x < x1:
        hit = extent(LineString([(x, y0 - 1), (x, y1 + 1)]))
        if hit:
            cols.append(box(x - step * 0.51, hit[1], x + step * 0.51, hit[3]))
        x += step
    return unary_union(rows).intersection(unary_union(cols))


def main_cluster(pieces, reach):
    """Wall pieces of the building only: the group of pieces (each within
    `reach` of the next) that spans the most ground. Other sets often put a
    detail, a key or notes on the plan sheet in the same heavy line; those
    sit apart from the building and are dropped. CMHC sets don't need this."""
    groups = unary_union([p.buffer(reach / 2) for p in pieces])
    groups = list(getattr(groups, "geoms", [groups]))
    if len(groups) < 2:
        return pieces
    tree = STRtree(pieces)
    best = max(groups, key=lambda g: g.envelope.area)
    return [pieces[i] for i in tree.query(best, "intersects")]


def exterior_outline(page, mm_per_pt):
    """Outside face of the exterior walls, as one polygon in PDF points."""
    half = BAND_MM / mm_per_pt
    pieces = wall_pieces(page, half, mm_per_pt)
    try:
        cmhc = wall_stroke(page) == WALL_STROKE
    except ValueError:
        cmhc = False
    if not cmhc:
        pieces = main_cluster(pieces, CLUSTER_MM / mm_per_pt)
    walls = close_along_walls(pieces, GAP_CLOSE_M * 1000 / mm_per_pt)
    inside = ortho_hull(walls, SCAN_MM / mm_per_pt)
    main = max(getattr(inside, "geoms", [inside]), key=lambda g: g.area)
    outline = Polygon(main.exterior).buffer(-half, join_style=2)
    # a thin neck (e.g. a stray line hugging the house) can split the shrunk
    # outline; the house is the biggest piece
    outline = max(getattr(outline, "geoms", [outline]), key=lambda g: g.area)
    if not cmhc:
        # Section marks and grid bubbles drawn in the wall weight can stick
        # out of the outline as narrow spikes: cut off anything under 600 mm
        # wide (no real bump-out is that thin).
        trim = SPIKE_MM / 2 / mm_per_pt
        opened = outline.buffer(-trim, join_style=2).buffer(trim, join_style=2)
        if not opened.is_empty:
            outline = max(getattr(opened, "geoms", [opened]), key=lambda g: g.area)
    outline = outline.simplify(100 / mm_per_pt)
    if outline.is_empty or not outline.area:
        raise ValueError("no closed building outline found on the plan")
    return outline


def calibrate(page, outline, mm_per_pt):
    """Check the measured building against its written overall dimensions
    and correct the scale when the plan isn't drawn at the scale we took
    (e.g. sheets marked NOT TO SCALE). Returns a new mm per point, or None
    when a side already agrees with a written dimension (3%), the length
    is within 15% of one, or rescaling the length to the biggest written
    dimension doesn't make the depth match one too.
    CMHC sets print their scale and are left alone."""
    try:
        if wall_stroke(page) == WALL_STROKE:
            return None
    except ValueError:
        pass  # no heavy wall line (hatched walls): not a CMHC set
    written = sorted({v for v, _ in dimension_values_mm(page) if v >= 2000})
    if not written:
        return None
    x0, y0, x1, y1 = outline.bounds
    short, long = sorted([(x1 - x0) * mm_per_pt, (y1 - y0) * mm_per_pt])

    def matched(size, tolerance):
        return any(abs(v - size) <= tolerance * v for v in written)

    # Both sides a few % off written dimensions by the same factor: the
    # scale is slightly off (sheets plotted to fit the paper), fine-tune it.
    near_long = min(written, key=lambda v: abs(v - long))
    near_short = min(written, key=lambda v: abs(v - short))
    k_long, k_short = near_long / long, near_short / short
    if (
        abs(k_long - k_short) <= 0.01
        and 0.005 < abs(k_long - 1) <= 0.08
    ):
        return mm_per_pt * (k_long + k_short) / 2
    if matched(long, 0.03) or matched(short, 0.03) or matched(long, 0.15):
        return None  # scale agrees (a porch or bay can widen one side a bit)
    # The overall dimension is the biggest number written on the plan.
    k = written[-1] / long
    if matched(short * k, 0.03) or abs(short - long) < 0.03 * long:
        return mm_per_pt * k
    return None


def wall_lengths(outline, mm_per_pt):
    """Length of each straight wall run in m (jogs under 100 mm merged)."""
    coords = list(outline.exterior.coords)
    return [LineString(pair).length * mm_per_pt / 1000 for pair in pairwise(coords)]


def main_wall_type(page):
    """The exterior wall tag used most on the plan (W1, W2...)."""
    tags = [w[4] for w in page.get_text("words") if re.fullmatch(r"W\d+", w[4])]
    return Counter(tags).most_common(1)[0][0] if tags else "W1"


def levels(doc, pdf_path):
    """{label: height m} from the level markers on elevations and sections.

    Each marker prints its height (e.g. "3.000") just below its name.
    """
    found = {}
    for title in ("ELEVATIONS", "SECTIONS"):
        try:
            page = doc[find_sheet(pdf_path, title)[0]]
        except ValueError:
            continue
        # word boxes as seen on the sheet (rotated sheets store them sideways)
        turn = page.rotation_matrix
        words = [(*(pymupdf.Rect(w[:4]) * turn), w[4]) for w in page.get_text("words")]
        for w in words:
            if re.fullmatch(r"-?\d+\.\d{3}", w[4]):
                above = sorted(
                    (
                        x
                        for x in words
                        if 0 < w[1] - x[1] < 12 and abs(x[0] - w[0]) < 80
                    ),
                    key=lambda x: x[0],
                )
                found.setdefault(" ".join(x[4] for x in above), float(w[4]))
    return found


def level(found, names):
    for label, height in found.items():
        if label.startswith(names):
            return height
    return None


def storey_heights(found, n_storeys, roof):
    """[(height m, where it came from)] for each storey, bottom up."""
    floors = [level(found, (name,)) for name in FLOOR_LEVELS]
    floors = [h for h in floors if h is not None]
    eave = level(found, EAVE_LEVEL)
    heights = []
    for k in range(n_storeys):
        if k + 1 < len(floors):
            heights.append((floors[k + 1] - floors[k], "level markers"))
        elif eave is not None and k < len(floors):
            heights.append((eave - floors[k], "level markers (U/S ROOF FRAMING)"))
        elif not roof or k >= len(floors) or level(found, TOP_LEVEL) is None:
            heights.append(
                (DEFAULT_STOREY_M, "NOT ON DRAWINGS: no level markers, 2.7 m assumed")
            )
        else:
            # No eave marker: the eave sits one roof rise below the top of
            # the roof (rise = slope x run of the biggest roof face).
            main = max(roof["faces"], key=lambda f: f["plan_area_m2"])
            top = level(found, TOP_LEVEL)
            source = (
                f"TOP OF ROOF {top:.2f} - roof rise {main['rise_m']:.2f} "
                f"({main['slope']} x {main['run_m']:.1f} m, roof plan)"
            )
            heights.append((max(top - main["rise_m"] - floors[k], 0.0), source))
    return heights


def wall_above_eaves(roof):
    """Wall area above the eaves, and its run of studs, from the roof faces.

    Each sloped face ends in two triangular wall ends (run x rise / 2
    each). A roof type with a single face is a mono-pitch roof and also
    has a full-height wall along its high edge.
    """
    area = run = 0.0
    for face in roof["faces"] if roof else []:
        area += face["run_m"] * face["rise_m"]
        run += 2 * face["run_m"]
        if sum(f["tag"] == face["tag"] for f in roof["faces"]) == 1 and face["rise_m"]:
            area += face["length_m"] * face["rise_m"]
            run += face["length_m"]
    return area, run


def wall_takeoff(pdf_path):
    doc = pymupdf.open(pdf_path)
    try:
        roof = roof_takeoff(pdf_path)
    except ValueError:  # no roof plan: heights from markers or defaults
        roof = None
    found = levels(doc, pdf_path)
    plans = floor_plans(pdf_path)
    if not plans:
        raise ValueError("no floor plan sheet found")
    heights = storey_heights(found, len(plans), roof)

    storeys = []
    for (index, title, view), (height, source) in zip(plans, heights):
        mm_per_pt = PT_TO_MM * view_scale(doc[index], view)
        page, where = view_page(doc, index, view, title)
        outline = exterior_outline(page, mm_per_pt)
        fixed = calibrate(page, outline, mm_per_pt)
        if fixed:
            mm_per_pt = fixed
            outline = exterior_outline(page, mm_per_pt)
        x0, y0, x1, y1 = outline.bounds
        perimeter = outline.length * mm_per_pt / 1000
        try:  # where windows and doors sit, for the 3D model only
            placed = wall_openings(
                page, list(outline.exterior.coords), wall_segments(page, mm_per_pt), mm_per_pt, pdf_path, index
            )
        except Exception:
            placed = []
        storeys.append(
            {
                "plan": f"page {index + 1} ({title})" + (f", {where}" if where else ""),
                "page_index": index,
                "outline_pt": list(outline.exterior.coords),
                "floor": view.split()[0],
                "outline_m": (
                    (x1 - x0) * mm_per_pt / 1000,
                    (y1 - y0) * mm_per_pt / 1000,
                ),
                "floor_area_m2": outline.area * (mm_per_pt / 1000) ** 2,
                "perimeter_m": perimeter,
                "wall_lengths_m": wall_lengths(outline, mm_per_pt),
                "wall_type": main_wall_type(page),
                "height_m": height,
                "height_source": source,
                "gross_area_m2": perimeter * height,
                "openings_pt": placed,
            }
        )

    above, run = wall_above_eaves(roof)
    try:
        openings = sum(line["area_m2"] for line in opening_takeoff(pdf_path)["lines"])
    except ValueError:  # no openings schedule: wall area stays gross (gap report)
        openings = 0.0
    gross = sum(s["gross_area_m2"] for s in storeys) + above
    doc.close()
    return {
        "storeys": storeys,
        "levels": found,
        "above_eaves_m2": above,
        "above_eaves_run_m": run,
        "wall_type": storeys[0]["wall_type"],
        "perimeter_m": storeys[0]["perimeter_m"],
        "gross_area_m2": gross,
        "openings_m2": openings,
        "net_area_m2": gross - openings,
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.walls <drawings.pdf>")

    r = wall_takeoff(sys.argv[1])
    print("Levels read from elevations/sections:")
    for label, height in sorted(r["levels"].items(), key=lambda kv: kv[1]):
        print(f"  {height:7.3f} m  {label}")
    print()
    print(
        f"{'floor':<8}{'outside m':>12}{'floor m2':>10}{'perim m':>9}{'height':>8}"
        f"{'wall m2':>9}  type  height from"
    )
    for s in r["storeys"]:
        size = f"{s['outline_m'][0]:.1f}x{s['outline_m'][1]:.1f}"
        print(
            f"{s['floor']:<8}{size:>12}{s['floor_area_m2']:>10.1f}"
            f"{s['perimeter_m']:>9.2f}{s['height_m']:>8.2f}{s['gross_area_m2']:>9.1f}"
            f"  {s['wall_type']:<5} {s['height_source']}"
        )
    print(
        f"Above eaves (gable/mono wall ends, from roof faces): {r['above_eaves_m2']:.1f} m2"
    )
    print(f"  gross wall area:  {r['gross_area_m2']:.1f} m2")
    print(f"  windows + doors: -{r['openings_m2']:.1f} m2")
    print(f"  net wall area:    {r['net_area_m2']:.1f} m2")
