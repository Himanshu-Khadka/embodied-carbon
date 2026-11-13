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
    try:
        index, title = find_sheet(pdf_path, "ROOF PLAN")
    except ValueError:  # US sets: the roof is shown on the roof framing plan
        index, title = find_sheet(pdf_path, "ROOF FRAMING PLAN")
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

    if not faces:
        # Not drawn as filled faces (CMHC style): outline from the walls.
        doc.close()
        return outline_roof(pdf_path, index, title)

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


SLOPE_TEXT = re.compile(r"\b(\d{1,2}(?:\.\d)?)\s*(?::|/|IN)\s*12\b")
DEFAULT_OVERHANG_M = 0.3
OVERHANG_NOTE = re.compile(r"\b(\d{1,2})\"\s*(?:TYP\.?|TYPICAL)?\s*(?:ROOF\s*)?OVERHANG")


def set_slope(doc):
    """Most common 'N:12' / 'N/12' roof slope written anywhere in the set,
    with its page number, or (0, None) when none is written (flat roof)."""
    found = {}
    for number, page in enumerate(doc, start=1):
        text = " ".join(page.get_text().upper().split())
        for match in SLOPE_TEXT.finditer(text):
            rise = float(match.group(1))
            if 0 < rise <= 16:
                found.setdefault(rise, []).append(number)
    if not found:
        return 0.0, None
    rise = max(found, key=lambda r: len(found[r]))
    return rise, found[rise][0]


def outline_roof(pdf_path, index, title):
    """Roof for sets that draw the roof plan as plain lines.

    Plan area = the top storey's measured outline grown by the overhang.
    The overhang comes from the roof plan's overall dimensions when one is
    a little longer than the storey (e.g. 38' roof over a 36' wall), else
    300 mm is assumed. Slope = the 'N:12' note in the set, else flat. A
    sloped roof is taken as a gable over the short side (assumed)."""
    from embodied_carbon.concrete import dimension_values_mm
    from embodied_carbon.intake import floor_plans, view_page
    from embodied_carbon.walls import exterior_outline

    doc = pymupdf.open(pdf_path)
    plans = floor_plans(pdf_path)
    if not plans:
        doc.close()
        raise ValueError("no floor plan to take the roof outline from")
    top_index, top_title, view = plans[-1]
    mm_per_pt = PT_TO_MM * view_scale(doc[top_index], view)
    top, _ = view_page(doc, top_index, view, top_title)
    outline = exterior_outline(top, mm_per_pt)
    x0, y0, x1, y1 = outline.bounds
    sides = sorted(((x1 - x0) * mm_per_pt / 1000, (y1 - y0) * mm_per_pt / 1000))
    roof_view, _ = view_page(doc, index, "ROOF PLAN", title)
    written = sorted({v / 1000 for v, _ in dimension_values_mm(roof_view)})
    overhang, source = DEFAULT_OVERHANG_M, "300 mm overhang ASSUMED (not on drawings)"
    note = OVERHANG_NOTE.search(" ".join(doc[index].get_text().upper().split()))
    if note:  # '12" TYP OVERHANG': the roof plan says it in words
        overhang = int(note.group(1)) * 0.0254
        source = f'{note.group(1)}" overhang (note on page {index + 1})'
    for side in reversed(sides if not note else []):
        longer = [v for v in written if side + 0.1 < v <= side + 1.3]
        if longer:
            overhang = (min(longer) - side) / 2
            source = f"{overhang * 1000:.0f} mm overhang from roof plan dimensions"
            break
    grown = outline.buffer(overhang * 1000 / mm_per_pt, join_style=2)
    plan_area = grown.area * (mm_per_pt / 1000) ** 2
    rise, slope_page = set_slope(doc)
    doc.close()
    width, length = sides[0] + 2 * overhang, sides[1] + 2 * overhang
    factor = math.sqrt(1 + (rise / 12) ** 2)
    if rise:
        run = width / 2
        shape = "shed roof (sheet title)" if "SHED" in title.upper() else "gable ASSUMED"
        slope = f"{rise:g}:12 (page {slope_page}), {shape}"
        faces = [
            {
                "tag": "R1",
                "run_m": run,
                "length_m": length,
                "rise_m": run * rise / 12,
                "slope": slope,
                "rise_per_12": rise,
                "plan_area_m2": plan_area / 2,
                "area_m2": plan_area / 2 * factor,
            }
            for _ in range(2)
        ]
    else:
        slope = "flat (no slope written on drawings)"
        faces = [
            {
                "tag": "R1",
                "run_m": width,
                "length_m": length,
                "rise_m": 0.0,
                "slope": slope,
                "rise_per_12": 0.0,
                "plan_area_m2": plan_area,
                "area_m2": plan_area,
            }
        ]
    return {
        "plan": f"page {index + 1} ({title}); outline from page {top_index + 1}, {source}",
        "scale_check": [],
        "faces": faces,
        "by_type": {"R1": plan_area * factor},
        "roof_type": "R1",
        "slope": slope,
        "rise_per_12": rise,
        "outline_m": (length, width),
        "plan_area_m2": plan_area,
        "slope_factor": factor,
        "roof_area_m2": plan_area * factor,
        "overhang_m": overhang,
        "overhang_source": source,
    }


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
