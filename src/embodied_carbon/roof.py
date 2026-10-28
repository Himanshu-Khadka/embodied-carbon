"""Roof takeoff (Phase 2, step 3).

Each roof face on the roof plan is measured on its own: plan area x the
slope factor of the slope note inside it (e.g. "3:12"), grouped by the
roof type tag (R1, R2...).
"""

import math
import re
import sys

import pymupdf
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union

from embodied_carbon.concrete import PT_TO_MM, check_scale, view_scale
from embodied_carbon.intake import find_sheet


def filled_shapes(page):
    """Filled shapes on a sheet as polygons in PDF points."""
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
        if len(points) >= 3:
            yield Polygon([(pt.x, pt.y) for pt in points]).buffer(0)


def roof_faces(page, mm_per_pt):
    """Each roof face is drawn as its own white filled shape (under the
    roofing seams). Faces under 1 m2 are symbols, not roof."""
    page_area = page.rect.width * page.rect.height
    min_area = (1000 / mm_per_pt) ** 2
    faces = []
    for shape in filled_shapes(page):
        if min_area < shape.area < 0.3 * page_area and not any(
            shape.equals_exact(f, 1) for f in faces
        ):
            faces.append(shape)
    return faces


def words_inside(words, shape, pattern):
    return [
        w[4]
        for w in words
        if re.fullmatch(pattern, w[4])
        and shape.contains(Point((w[0] + w[2]) / 2, (w[1] + w[3]) / 2))
    ]


def roof_takeoff(pdf_path):
    doc = pymupdf.open(pdf_path)
    index, title = find_sheet(pdf_path, "ROOF PLAN")
    page = doc[index]
    mm_per_pt = PT_TO_MM * view_scale(page, "ROOF PLAN")
    words = page.get_text("words")
    tags = [w for w in words if re.fullmatch(r"R\d+", w[4])]

    faces = []
    for shape in roof_faces(page, mm_per_pt):
        slopes = words_inside(words, shape, r"\d+(?:\.\d+)?:12")
        rise = float(slopes[0].split(":")[0]) if slopes else 0.0
        inside = words_inside(words, shape, r"R\d+")
        if inside:
            tag = inside[0]
        else:  # one tag can label two faces of the same roof
            c = shape.centroid
            tag = min(tags, key=lambda w: c.distance(Point(w[0], w[1])))[4]
        plan_area = shape.area * (mm_per_pt / 1000) ** 2
        factor = math.sqrt(1 + (rise / 12) ** 2)
        x0, y0, x1, y1 = shape.bounds
        # A face slopes across its short side (eave to ridge).
        run = min(x1 - x0, y1 - y0) * mm_per_pt / 1000
        faces.append(
            {
                "tag": tag,
                "run_m": run,
                "length_m": max(x1 - x0, y1 - y0) * mm_per_pt / 1000,
                "rise_m": run * rise / 12,
                "slope": f"{rise:g}:12" if slopes else "flat (no slope on plan)",
                "rise_per_12": rise,
                "plan_area_m2": plan_area,
                "area_m2": plan_area * factor,
            }
        )

    by_type = {}
    for face in faces:
        by_type[face["tag"]] = by_type.get(face["tag"], 0.0) + face["area_m2"]
    outline = unary_union(roof_faces(page, mm_per_pt))
    x0, y0, x1, y1 = outline.bounds
    main = max(faces, key=lambda f: f["plan_area_m2"])
    plan_area = sum(f["plan_area_m2"] for f in faces)
    roof_area = sum(f["area_m2"] for f in faces)
    result = {
        "plan": f"page {index + 1} ({title})",
        "scale_check": check_scale(page, outline, mm_per_pt),
        "faces": faces,
        "by_type": by_type,
        "roof_type": max(by_type, key=by_type.get),
        "slope": main["slope"],
        "rise_per_12": main["rise_per_12"],
        "outline_m": ((x1 - x0) * mm_per_pt / 1000, (y1 - y0) * mm_per_pt / 1000),
        "plan_area_m2": plan_area,
        "slope_factor": roof_area / plan_area,
        "roof_area_m2": roof_area,
    }
    doc.close()
    return result


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.roof <drawings.pdf>")

    r = roof_takeoff(sys.argv[1])
    print(f"Roof plan: {r['plan']}")
    for dimension, measured, error in r["scale_check"]:
        print(
            f"  check: drawn {dimension} mm, measured {measured:.0f} mm ({error:+.2f}%)"
        )
    print(f"{'face':<6}{'type':<6}{'slope':<24}{'plan m2':>9}{'roof m2':>9}")
    for i, face in enumerate(r["faces"], 1):
        print(
            f"{i:<6}{face['tag']:<6}{face['slope']:<24}"
            f"{face['plan_area_m2']:>9.1f}{face['area_m2']:>9.1f}"
        )
    print(f"{'Total':<36}{r['plan_area_m2']:>9.1f}{r['roof_area_m2']:>9.1f}")
    for tag, area in sorted(r["by_type"].items()):
        print(f"  {tag}: {area:.1f} m2")
