"""Exterior wall takeoff (Phase 2, steps 2 and 4).

Gross exterior wall area = outside perimeter (measured on the floor plan)
x average wall height (elevations + roof slope). Net area = gross minus
windows and exterior doors.
"""

import re
import sys
from collections import Counter
from itertools import pairwise

import pymupdf
from shapely.geometry import LineString, Polygon
from shapely.ops import polygonize, unary_union

from embodied_carbon.concrete import PT_TO_MM, view_scale
from embodied_carbon.intake import find_sheet
from embodied_carbon.openings import opening_takeoff
from embodied_carbon.roof import roof_takeoff

GAP_CLOSE_M = 1.0  # doors and windows leave gaps in the wall lines; close up to 2 m


def wall_shapes(page, width):
    """Closed shapes drawn with one stroke width (walls are closed outlines;
    grid lines are loose dashes, so they never form a shape)."""
    segments = []
    for drawing in page.get_drawings():
        if abs((drawing.get("width") or 0) - width) > 0.01:
            continue
        for item in drawing["items"]:
            if item[0] == "l":
                # Round to whole points so line ends that nearly touch meet.
                a = (round(item[1].x), round(item[1].y))
                b = (round(item[2].x), round(item[2].y))
                if a != b:
                    segments.append(LineString([a, b]))
    return unary_union(list(polygonize(unary_union(segments))))


def exterior_outline(page, mm_per_pt):
    """Outside face of the exterior walls, as one polygon in PDF points."""
    widths = Counter(
        round(d["width"], 2) for d in page.get_drawings() if (d.get("width") or 0) >= 1
    )
    # Walls are the stroke width whose closed shapes cover the most area.
    walls = max((wall_shapes(page, w) for w in widths), key=lambda g: g.area)

    r = GAP_CLOSE_M * 1000 / mm_per_pt
    closed = walls.buffer(r, join_style=2).buffer(-r, join_style=2)
    parts = getattr(closed, "geoms", [closed])
    return Polygon(max(parts, key=lambda g: g.area).exterior)


def wall_lengths(outline, mm_per_pt):
    """Length of each straight wall run in m (jogs under 100 mm merged)."""
    coords = list(outline.simplify(100 / mm_per_pt).exterior.coords)
    return [LineString(pair).length * mm_per_pt / 1000 for pair in pairwise(coords)]


def main_wall_type(page):
    """The exterior wall tag used most on the plan (W1, W2...)."""
    tags = [w[4] for w in page.get_text("words") if re.fullmatch(r"W\d+", w[4])]
    return Counter(tags).most_common(1)[0][0]


def level_line_y(page, label, max_gap):
    """y of the horizontal line drawn just below a level label."""
    hits = page.search_for(label)
    if not hits:
        return None
    rect = hits[0]
    ys = [
        item[1].y
        for drawing in page.get_drawings()
        for item in drawing["items"]
        if item[0] == "l"
        and abs(item[1].y - item[2].y) < 0.1
        and min(item[1].x, item[2].x) <= rect.x1
        and max(item[1].x, item[2].x) >= rect.x0
        and rect.y0 < item[1].y < rect.y1 + max_gap
    ]
    return min(ys) if ys else None


def mean_wall_height(doc, page_index, roof):
    """Average wall height up to the underside of the roof framing, in m.

    The elevations give the low wall (GROUND FLOOR to U/S ROOF FRAMING).
    The roof rises by slope x run across the building, so on average the
    walls are half that rise taller. For a mono-pitch roof, perimeter x
    this height is the exact gross wall area.
    """
    page = doc[page_index]
    mm_per_pt = PT_TO_MM * view_scale(page, "BUILDING ELEVATION")
    ground = level_line_y(page, "GROUND FLOOR", 15)
    eave = level_line_y(page, "U/S ROOF FRAMING", 15)
    if ground is None or eave is None:
        raise ValueError("elevation needs GROUND FLOOR and U/S ROOF FRAMING levels")
    low = (ground - eave) * mm_per_pt / 1000

    # Assumes the roof slopes across the short side of the roof (true for
    # ADU 01; check the slope arrow on the roof plan for other designs).
    run = min(roof["outline_m"])
    rise = run * roof["rise_per_12"] / 12
    return low, low + rise / 2


def wall_takeoff(pdf_path):
    doc = pymupdf.open(pdf_path)

    plan_index, plan_title = find_sheet(pdf_path, "MAIN FLOOR PLAN")
    plan = doc[plan_index]
    mm_per_pt = PT_TO_MM * view_scale(plan, "MAIN FLOOR PLAN")
    outline = exterior_outline(plan, mm_per_pt)
    x0, y0, x1, y1 = outline.bounds

    roof = roof_takeoff(pdf_path)
    elevation_index, _ = find_sheet(pdf_path, "ELEVATIONS")
    low, height = mean_wall_height(doc, elevation_index, roof)
    perimeter = outline.length * mm_per_pt / 1000
    openings = sum(line["area_m2"] for line in opening_takeoff(pdf_path)["lines"])

    result = {
        "plan": f"page {plan_index + 1} ({plan_title})",
        "outline_m": ((x1 - x0) * mm_per_pt / 1000, (y1 - y0) * mm_per_pt / 1000),
        "floor_area_m2": outline.area * (mm_per_pt / 1000) ** 2,
        "perimeter_m": perimeter,
        "wall_lengths_m": wall_lengths(outline, mm_per_pt),
        "low_wall_m": low,
        "height_m": height,
        "wall_type": main_wall_type(plan),
        "gross_area_m2": perimeter * height,
        "openings_m2": openings,
        "net_area_m2": perimeter * height - openings,
    }
    doc.close()
    return result


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.walls <drawings.pdf>")

    r = wall_takeoff(sys.argv[1])
    print(f"Plan: {r['plan']}")
    print(f"  outside of walls: {r['outline_m'][0]:.2f} x {r['outline_m'][1]:.2f} m")
    print(f"  gross floor area: {r['floor_area_m2']:.1f} m2")
    print(f"Exterior wall type: {r['wall_type']}")
    print(f"  perimeter:        {r['perimeter_m']:.2f} m  (measured)")
    print(f"  low wall:         {r['low_wall_m']:.2f} m  (measured on elevations)")
    print(f"  average height:   {r['height_m']:.2f} m  (low wall + half the roof rise)")
    print(f"  gross wall area:  {r['gross_area_m2']:.1f} m2")
    print(f"  windows + doors: -{r['openings_m2']:.1f} m2")
    print(f"  net wall area:    {r['net_area_m2']:.1f} m2")
