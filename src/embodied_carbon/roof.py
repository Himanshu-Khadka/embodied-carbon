"""Roof takeoff (Phase 2, step 3).

Roof area = outline on the roof plan (measured) x slope factor (from the
slope note, e.g. "3:12").
"""

import math
import re
import sys

import pymupdf
from shapely.geometry import Polygon

from embodied_carbon.concrete import PT_TO_MM, check_scale, view_scale
from embodied_carbon.intake import find_sheet


def roof_outline(page):
    """The roof surface on the roof plan, as a polygon in PDF points.

    The roof is drawn as one big filled shape (white fill under the
    roofing seams), so take the largest filled shape that is not the
    whole sheet.
    """
    page_area = page.rect.width * page.rect.height
    best = None
    for drawing in page.get_drawings():
        if drawing["type"] not in ("f", "fs"):
            continue
        points = []
        for item in drawing["items"]:
            if item[0] == "l":
                points += [item[1], item[2]]
            elif item[0] == "re":
                r = item[1]
                points += [r.tl, r.tr, r.br, r.bl]
        if len(points) < 3:
            continue
        shape = Polygon([(pt.x, pt.y) for pt in points]).buffer(0)
        if shape.area < 0.3 * page_area and (best is None or shape.area > best.area):
            best = shape
    return best


def roof_takeoff(pdf_path):
    doc = pymupdf.open(pdf_path)
    index, title = find_sheet(pdf_path, "ROOF PLAN")
    page = doc[index]
    mm_per_pt = PT_TO_MM * view_scale(page, "ROOF PLAN")

    outline = roof_outline(page)
    plan_area = outline.area * (mm_per_pt / 1000) ** 2

    text = page.get_text()
    slope = re.search(r"(\d+(?:\.\d+)?)\s*:\s*12\b", text)
    rise = float(slope.group(1)) if slope else 0.0
    factor = math.sqrt(1 + (rise / 12) ** 2)
    tags = re.findall(r"\bR\d+\b", text)
    x0, y0, x1, y1 = outline.bounds

    result = {
        "plan": f"page {index + 1} ({title})",
        "scale_check": check_scale(page, outline, mm_per_pt),
        "roof_type": tags[0] if tags else "?",
        "slope": f"{rise:g}:12",
        "rise_per_12": rise,
        "outline_m": ((x1 - x0) * mm_per_pt / 1000, (y1 - y0) * mm_per_pt / 1000),
        "pitch_deg": math.degrees(math.atan(rise / 12)),
        "plan_area_m2": plan_area,
        "slope_factor": factor,
        "roof_area_m2": plan_area * factor,
    }
    doc.close()
    return result


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.roof <drawings.pdf>")

    r = roof_takeoff(sys.argv[1])
    print(f"Roof plan: {r['plan']}")
    for dimension, measured, error in r["scale_check"]:
        print(f"  check: drawn {dimension} mm, measured {measured:.0f} mm ({error:+.2f}%)")
    print(f"Roof type: {r['roof_type']}, slope {r['slope']} ({r['pitch_deg']:.1f} deg)")
    print(f"  plan area:  {r['plan_area_m2']:.1f} m2  (measured)")
    print(f"  x slope:    {r['slope_factor']:.3f}")
    print(f"  roof area:  {r['roof_area_m2']:.1f} m2")
