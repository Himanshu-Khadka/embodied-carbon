"""Interior walls as drawn, for the 3D model.

The carbon takeoff (partitions.py) pairs face lines of one exact line
weight, which is right for counting but misses walls drawn in another pen
(thin partitions, hatched fire-rated walls) and catches counters drawn in the
wall pen. The 3D model should look like the plan, so here walls are read the
way a person reads them: a wall is a narrow strip of paper between two heavy
lines (or a strip filled solid), running on for a while.

On a grid of about 10 mm:
1. ink = the plan's heavier solid lines (not hatching, furniture or dashed
   hidden lines), plus solid dark fills, plus the grey wall faces of units
   drawn in halftone because they repeat Unit 1;
2. a cell is in a wall when, along a row (or column), paper runs from heavy
   ink to heavy ink across no more than the widest wall;
3. those strips are kept only where they run on for 300 mm or more along
   the wall, so a single crossing of two lines is not a wall;
4. each strip becomes a rectangle: centre line, length, thickness.

Nothing here changes the carbon: these rectangles only draw the 3D model.
"""

import math

import numpy as np
import pymupdf
from shapely.geometry import Polygon

from embodied_carbon.partitions import halftone_faces
from embodied_carbon.wallnet import drawing_segments
from embodied_carbon.walls import BLACK, wall_stroke

CELL_MM = 10.0  # grid size
MIN_WALL_MM = 75  # narrower strips are two lines drawn close (a shelf, a rim, insulation)
MAX_WALL_MM = 420  # widest wall we look for (double-stud demising wall)
THICK_MM = 260  # walls thicker than this are demising walls, which run long
LONG_MM = 2000
RUN_MM = 300  # a wall runs on at least this far
OUTSIDE_MM = 350  # strips this close inside the outline belong to the outside wall
MAX_CELLS = 4_000_000  # keep the grid small on huge sheets


def _ink(page, stroke, mm_per_pt, cell_pt, origin, shape, halftone=()):
    """Raster of heavy solid ink (lines and dark fills) around the plan,
    plus the grey wall faces of repeat units."""
    import cv2

    h, w = shape
    ink = np.zeros((h, w), np.uint8)
    min_width = max(0.3, 0.6 * stroke)
    x0, y0 = origin

    def px(p):
        return (int(round((p[0] - x0) / cell_pt)), int(round((p[1] - y0) / cell_pt)))

    box = pymupdf.Rect(x0, y0, x0 + w * cell_pt, y0 + h * cell_pt)
    for d in page.get_drawings():
        r = d["rect"]  # a straight line's rect has no area, so test the edges
        if r.x1 < box.x0 or r.x0 > box.x1 or r.y1 < box.y0 or r.y0 > box.y1:
            continue
        dashes = d.get("dashes")
        if dashes and dashes not in ("[] 0", "[] 0.0"):
            continue  # hidden lines: beams, cabinets above, the floor above
        color, fill = d.get("color"), d.get("fill")
        stroked = color and max(color) <= BLACK and (d.get("width") or 0) >= min_width
        filled = fill and max(fill) <= BLACK
        if not (stroked or filled):
            continue
        segs = list(drawing_segments(d))
        if stroked:
            for a, b in segs:
                cv2.line(ink, px(a), px(b), 1, 1)
        # solid fills: only wall-sized ones (vector text is drawn as small fills)
        # solid fills: only wall-shaped ones (long and thin); vector text and
        # fixtures are drawn as small or squat fills
        long_side, short_side = max(r.width, r.height), min(r.width, r.height)
        if filled and (long_side * mm_per_pt < RUN_MM or long_side < 3 * short_side):
            filled = False
        if filled and len(segs) >= 3:
            poly = np.array([px(a) for a, _ in segs], np.int32)
            cv2.fillPoly(ink, [poly], 1)
    for a, b in halftone:
        cv2.line(ink, px(a), px(b), 1, 1)
    return ink


def _sandwich(ink, max_cells, min_cells):
    """Cells on paper between ink to the left and right within a wall's width
    (rows); the same down columns comes from the transposed grid."""
    h, w = ink.shape
    out = np.zeros_like(ink)
    for y in range(h):
        row = ink[y]
        xs = np.flatnonzero(row)
        if len(xs) < 2:
            continue
        gaps = np.diff(xs) - 1
        for i in np.flatnonzero((gaps >= min_cells) & (gaps <= max_cells)):
            out[y, xs[i] : xs[i + 1] + 1] = 1  # the paper and both faces
    return out


def _strips(mask, along_rows, min_run, cell_mm):
    """Rectangles (c0, c1 across, a0, a1 along) of each strip that runs on."""
    import cv2

    # keep only what runs on along the wall: open with a long thin kernel
    k = (1, min_run) if along_rows else (min_run, 1)  # (w, h): vertical walls run down rows
    kept = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, k))
    n, labels, stats, _ = cv2.connectedComponentsWithStats(kept, connectivity=4)
    rects = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if along_rows:  # a vertical wall: thin in x, long in y
            across, along = w, h
        else:
            across, along = h, w
        if along < min_run or across * cell_mm > MAX_WALL_MM + 2 * cell_mm:
            # a blob wider than a wall: take its typical width row by row
            sub = labels[y : y + h, x : x + w] == i
            widths = sub.sum(axis=1) if along_rows else sub.sum(axis=0)
            widths = widths[widths > 0]
            if not len(widths) or np.median(widths) * cell_mm > MAX_WALL_MM + 2 * cell_mm:
                continue
        rects.append((x, y, w, h))
    return rects


def model_walls(page, outline_pt, stroke, mm_per_pt, halftone=()):
    """Interior wall rectangles in PDF points: [(x0, y0, x1, y1, thickness_mm)].
    `halftone`: grey wall faces of repeat units (partitions.halftone_faces)."""
    try:
        import cv2  # noqa: F401
    except ImportError:  # the engine still runs without OpenCV; the 3D uses the takeoff's walls
        return []
    if not mm_per_pt or len(outline_pt) < 3:
        return []
    poly = Polygon(outline_pt)
    if not poly.is_valid or poly.area <= 0:
        return []
    margin = 500 / mm_per_pt
    bx0, by0, bx1, by1 = poly.bounds
    bx0, by0, bx1, by1 = bx0 - margin, by0 - margin, bx1 + margin, by1 + margin
    cell_pt = CELL_MM / mm_per_pt
    w = int(math.ceil((bx1 - bx0) / cell_pt))
    h = int(math.ceil((by1 - by0) / cell_pt))
    if w * h > MAX_CELLS:  # coarser grid, same physical sizes
        f = math.sqrt(w * h / MAX_CELLS)
        cell_pt *= f
        w, h = int(math.ceil(w / f)), int(math.ceil(h / f))
    cell_mm = cell_pt * mm_per_pt
    # drawing coordinates are unrotated page space; so is the outline
    ink = _ink(page, stroke, mm_per_pt, cell_pt, (bx0, by0), (h, w), halftone)
    import cv2

    max_cells = int(MAX_WALL_MM / cell_mm)
    min_cells = max(1, int(MIN_WALL_MM / cell_mm))
    run = max(3, int(RUN_MM / cell_mm))
    rows = _sandwich(ink, max_cells, min_cells)  # vertical walls
    cols = _sandwich(ink.T.copy(), max_cells, min_cells).T.copy()  # horizontal walls
    # solid poché is a wall by itself
    solid = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((min_cells + 1, min_cells + 1), np.uint8))
    rows |= solid
    cols |= solid

    # only inside the building, past the outside wall
    inner = poly.buffer(-OUTSIDE_MM / mm_per_pt)
    if inner.is_empty:
        return []
    keep = np.zeros((h, w), np.uint8)
    for g in getattr(inner, "geoms", [inner]):
        pts = np.array([((x - bx0) / cell_pt, (y - by0) / cell_pt) for x, y in g.exterior.coords], np.int32)
        cv2.fillPoly(keep, [pts], 1)
    rows &= keep
    cols &= keep

    out = []
    for along_rows, mask in ((True, rows), (False, cols)):
        for x, y, ww, hh in _strips(mask, along_rows, run, cell_mm):
            thick = (ww if along_rows else hh) * cell_mm
            length = (hh if along_rows else ww) * cell_mm
            if thick < MIN_WALL_MM:
                continue
            if thick > THICK_MM and length < LONG_MM:
                continue  # a squat block: a counter, a tub, a stair landing
            thick = min(max(thick, 80), MAX_WALL_MM)
            out.append(
                (
                    bx0 + x * cell_pt,
                    by0 + y * cell_pt,
                    bx0 + (x + ww) * cell_pt,
                    by0 + (y + hh) * cell_pt,
                    round(thick),
                )
            )
    return out


def drawn_walls(page, outline_pt, perimeter_m):
    """model_walls for a measured plan; never stops the report."""
    pts = [tuple(p) for p in outline_pt]
    length_pt = sum(math.dist(a, b) for a, b in zip(pts, pts[1:] + pts[:1]))
    if not length_pt or not perimeter_m:
        return []
    mm_per_pt = perimeter_m * 1000 / length_pt
    try:
        stroke = wall_stroke(page)
        halftone = halftone_faces(page, stroke, mm_per_pt)
    except ValueError:  # no wall pen (hatched walls): no repeat units to tell by it
        stroke, halftone = 0.5, []
    try:
        return model_walls(page, pts, stroke, mm_per_pt, halftone)
    except Exception:  # a picture aid: a failure here must not lose the takeoff
        return []
