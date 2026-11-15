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

from embodied_carbon.concrete import PT_TO_MM, check_scale, scale_in, view_scale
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


ELEVATION_LINE_PT = 50  # roof edges on an elevation are long lines; stone and hatching are short
SLOPE_LINES_MIN = 5  # this many long lines at one slope across the elevations make it the roof


def elevation_slope(doc, pdf_path):
    """Roof slope measured on the elevation drawings, for sets whose slope
    note is drawn as lines (not text): the most common angle of the long
    sloped solid lines (roof edges, fascia, soffit), as rise per 12, and
    whether the roof is a gable (two slopes meeting at a ridge) or a shed,
    and for a gable how wide its end is (m), which says which way the ridge runs.
    (0, None, None, None) when the elevations show no clear roof slope (flat)."""
    from collections import Counter

    from embodied_carbon.intake import index_sheets
    from embodied_carbon.wallnet import drawing_segments

    counts, pages, lines = Counter(), {}, {}
    for sheet in index_sheets(pdf_path):
        title = sheet["title"].upper()
        if "ELEVATION" not in title or "OPTION 2" in title:
            continue  # the first roof option is the one measured
        page = doc[sheet["page"] - 1]
        for drawing in page.get_drawings():
            dashes = (drawing.get("dashes") or "").strip()
            if dashes and dashes.split("]")[0].strip("[ 0.,"):
                continue  # dashed: reference lines (angular plane), hidden edges
            for a, b in drawing_segments(drawing):
                if math.dist(a, b) < ELEVATION_LINE_PT:
                    continue
                angle = abs(math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))) % 180
                angle = min(angle, 180 - angle)
                if not 4 < angle < 60:
                    continue
                rise = round(12 * math.tan(math.radians(angle)) * 2) / 2
                counts[rise] += 1
                pages.setdefault(rise, sheet["page"])
                lines.setdefault((rise, sheet["page"]), []).append((a, b))
    if not counts:
        return 0.0, None, None, None
    rise = max(counts, key=lambda r: (counts[r], -r))
    rest = max((counts[r] for r in counts if abs(r - rise) > 0.5), default=0)
    if counts[rise] < SLOPE_LINES_MIN or counts[rise] < 1.5 * rest:
        return 0.0, None, None, None
    page = pages[rise]
    # gable: on some elevation a rising and a falling roof line meet at their top
    found = [l for r in (rise - 0.5, rise, rise + 0.5) for l in lines.get((r, page), [])]
    tops = [(min((a, b), key=lambda p: p[1]), (b[1] - a[1]) * (b[0] - a[0]) > 0) for a, b in found]
    # gable: on some elevation a rising and a falling roof line meet at their top
    span = None
    for i, (a1, b1) in enumerate(found):
        for a2, b2 in found[i + 1 :]:
            t1, t2 = min((a1, b1), key=lambda p: p[1]), min((a2, b2), key=lambda p: p[1])
            s1 = (b1[1] - a1[1]) * (b1[0] - a1[0]) > 0
            s2 = (b2[1] - a2[1]) * (b2[0] - a2[0]) > 0
            if s1 != s2 and math.dist(t1, t2) < 3:
                xs = (a1[0], b1[0], a2[0], b2[0])
                span = max(span or 0, max(xs) - min(xs))
    if span is None:
        return rise, page, "shed", None
    # how wide the gable end is, to tell which way the ridge runs
    scale = None
    try:  # the sheet scale, often drawn as lines: read by OCR first
        from embodied_carbon import ocr

        scale = next((scale_in(t) for t, _ in ocr.page_lines(pdf_path, page - 1) if scale_in(t)), None)
    except Exception:
        pass
    if scale is None:
        try:
            scale = view_scale(doc[page - 1], "ELEVATION")
        except ValueError:
            pass
    span_m = span * PT_TO_MM * scale / 1000 if scale else None
    return rise, page, "gable", span_m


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
    measured = gable_span = None
    if not rise:  # no slope note in the text: measure it on the elevations
        rise, slope_page, measured, gable_span = elevation_slope(doc, pdf_path)
    doc.close()
    width, length = sides[0] + 2 * overhang, sides[1] + 2 * overhang
    factor = math.sqrt(1 + (rise / 12) ** 2)
    if rise:
        run = width / 2
        if measured:
            shape = f"{measured} roof (measured on the elevations)"
            slope = f"{rise:g}:12 (measured on the elevations, page {slope_page}), {shape}"
        else:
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
        "gable_span_m": gable_span,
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
