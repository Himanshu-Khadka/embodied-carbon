"""Stairs on a floor plan, for the 3D model.

A flight of stairs is drawn as a row of tread lines: equal parallel lines,
one going (about 260 mm) apart, each as long as the stair is wide. Here:

1. tread lines = solid straight lines 600 to 1500 mm long, black or the
   halftone grey of repeat units;
2. a run = three or more of them side by side, the same length, the same
   spacing (200 to 330 mm);
3. the way up comes from the "UP" or "DN" label drawn at one end of the run
   (the label sits where the arrow starts);
4. the riser count comes from the plan's STAIRS note ("14 RISERS @ 200mm")
   when there is one.

Nothing here changes the carbon: the drawings give no stair build-up
(stringers, treads) to measure, so stairs are drawn in the model only.
"""

import math
import re
from collections import defaultdict
from typing import Any

import pymupdf
from shapely.geometry import Point, Polygon

from embodied_carbon.partitions import HALFTONE
from embodied_carbon.wallnet import drawing_segments

GOING_MM = (200, 330)  # tread depth: spacing of the tread lines
WIDTH_MM = (600, 1500)  # stair width: length of a tread line
MIN_TREADS = 3
SAME_MM = 40  # tread lines of one run start and end within this of each other
EVEN = 0.12  # and are spaced evenly within this share of the going
LABEL_MM = 1500  # an UP / DN label this close to a run's end gives its direction
RISERS = re.compile(r"\b(\d+)\s*R(?:ISERS?)?\s*@", re.I)


def tread_lines(page: pymupdf.Page, mm_per_pt: float) -> dict[bool, set[tuple[float, float, float]]]:
    """Candidate tread lines: {True: {(y, x0, x1)} horizontal, False: {(x, y0, y1)}},
    in PDF points rounded to 0.1 (CAD exports often draw a line several times)."""
    lines = {True: set(), False: set()}
    lo, hi = WIDTH_MM[0] / mm_per_pt, WIDTH_MM[1] / mm_per_pt
    for drawing in page.get_drawings():
        color = drawing.get("color")
        if not color or max(color) > HALFTONE or max(color) - min(color) > 0.05:
            continue
        for a, b in drawing_segments(drawing):
            if abs(a[1] - b[1]) < 0.3 and lo <= abs(a[0] - b[0]) <= hi:
                lines[True].add((round(a[1], 1), round(min(a[0], b[0]), 1), round(max(a[0], b[0]), 1)))
            elif abs(a[0] - b[0]) < 0.3 and lo <= abs(a[1] - b[1]) <= hi:
                lines[False].add((round(a[0], 1), round(min(a[1], b[1]), 1), round(max(a[1], b[1]), 1)))
    return lines


def runs(lines: dict[bool, set[tuple[float, float, float]]], mm_per_pt: float) -> list[tuple[bool, float, float, float, float, int]]:
    """Rows of evenly spaced equal tread lines:
    [(horizontal treads, first tread, last tread, start, end, count)] in PDF points."""
    same = SAME_MM / mm_per_pt
    found = []
    for horizontal, parallel in lines.items():
        groups = defaultdict(list)  # tread lines by where they start and end
        for c, s0, s1 in sorted(parallel):
            key = next((k for k in groups if abs(k[0] - s0) < same and abs(k[1] - s1) < same), (s0, s1))
            if not groups[key] or c - groups[key][-1] > 1 / mm_per_pt:  # the same line drawn twice
                groups[key].append(c)
        for (s0, s1), cs in groups.items():
            row = [cs[0]]
            for c in cs[1:] + [math.inf]:
                step = (c - row[-1]) * mm_per_pt
                going = (row[1] - row[0]) * mm_per_pt if len(row) > 1 else step
                if GOING_MM[0] <= step <= GOING_MM[1] and abs(step - going) <= EVEN * going:
                    row.append(c)
                    continue
                if len(row) >= MIN_TREADS:
                    found.append((horizontal, row[0], row[-1], s0, s1, len(row)))
                row = [c]
    return found


def risers_written(text: str) -> int | None:
    """Riser count from a plan's STAIRS note ("14 RISERS @ 200mm", "16R@193mm"), or None."""
    m = RISERS.search(text)
    return int(m[1]) if m and 3 <= int(m[1]) <= 30 else None


def plan_stairs(page: pymupdf.Page, outline_pt: list[tuple[float, float]], mm_per_pt: float) -> list[dict[str, Any]]:
    """Each stair run inside the building: "pt", the middle of its first and
    last tread lines (PDF points), from the bottom to the top when an UP or
    DN label says which way it goes ("direction": "up" = the flight rises
    from this floor, "down" = it comes up to this floor, None = no label);
    width, number of tread lines, going, and the riser count if written."""
    inside = Polygon(outline_pt)
    words = [((w[0] + w[2]) / 2, (w[1] + w[3]) / 2, w[4].upper().strip(".:")) for w in page.get_text("words")]
    labels = [(x, y, "up" if t == "UP" else "down") for x, y, t in words if t in ("UP", "DN", "DOWN")]
    risers = risers_written(page.get_text())
    reach = LABEL_MM / mm_per_pt
    out = []
    for horizontal, c0, c1, s0, s1, n in runs(tread_lines(page, mm_per_pt), mm_per_pt):
        mid = (s0 + s1) / 2
        a, b = ((mid, c0), (mid, c1)) if horizontal else ((c0, mid), (c1, mid))
        if not (inside.contains(Point(a)) and inside.contains(Point(b))):
            continue  # title block tables, legends, porch steps
        near, label = min(
            ((min(math.dist(a, lb[:2]), math.dist(b, lb[:2])), lb) for lb in labels),
            key=lambda t: t[0],
            default=(math.inf, None),
        )
        direction = None
        if near <= reach:
            direction = label[2]
            at_a = math.dist(a, label[:2]) < math.dist(b, label[:2])
            if at_a != (direction == "up"):  # "UP" sits at the bottom of the flight, "DN" at its top
                a, b = b, a
        out.append(
            {
                "pt": [a, b],
                "width_m": round((s1 - s0) * mm_per_pt / 1000, 3),
                "treads": n,
                "going_m": round((c1 - c0) / (n - 1) * mm_per_pt / 1000, 3),
                "direction": direction,
                "risers": risers,
            }
        )
    return out
