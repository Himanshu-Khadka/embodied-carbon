"""Where the windows and doors sit in the outside walls, for the 3D model.

The cut wall lines on a plan stop at every window and door. Along each side
of the measured outline, the wall lines that run beside it are projected
onto it; the gaps between them are the openings. A door swing (a curve)
drawn at a gap makes it a door, otherwise it is a window. The carbon count
does not use this (it takes window and door sizes from the schedules); the
3D model places the openings with it.
"""

import math
import re

import pymupdf

from embodied_carbon.wallnet import drawing_segments

BAND_MM = 450  # wall lines this close to the outline side belong to it
MIN_GAP_MM = 450  # narrower gaps are line joins, not openings
MAX_GAP_MM = 5500  # wider gaps are open sides (porches), not openings
ANGLE_DEG = 3
ISLAND_MM = 250
LABEL_MM = 1500  # a size label this close to an opening names it
SIZE = re.compile(r"^(\d{2,3})\s*[xX]\s*(\d{2,3})$")  # 24x48: width x height, inches
INCH_MM = 25.4
# typical heights when the plan gives none (m): head of windows and doors
HEAD_M = 2.1
WINDOW_H_M = 1.2
DOOR_H_M = 2.03
GARAGE_H_M = 2.13  # drawn bits shorter than this between two gaps are part of the opening


def outline_sides(outline_pt, min_pt):
    """Straight sides of the outline, short jogs dropped."""
    pts = [tuple(p) for p in outline_pt]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    sides = []
    for i, a in enumerate(pts):
        b = pts[(i + 1) % len(pts)]
        if math.dist(a, b) >= min_pt:
            sides.append((a, b))
    return sides


def hatch_marks(page):
    """Short 45-degree lines of any colour: the hatching inside drawn walls.
    Openings are where the hatching stops."""
    out = []
    for drawing in page.get_drawings():
        # stroked lines only: filled marks (window ticks) are not hatching
        if not drawing.get("color") or drawing.get("type") != "s":
            continue
        for a, b in drawing_segments(drawing):
            dx, dy = b[0] - a[0], b[1] - a[1]
            length = math.hypot(dx, dy)
            angle = math.degrees(math.atan2(dy, dx)) % 90
            if 0.5 < length < 40 and abs(angle - 45) < 5:
                out.append((a, b))
    return out


def door_swings(page):
    """Middle points of the curves drawn on the plan (door swings)."""
    out = []
    for drawing in page.get_drawings():
        for item in drawing["items"]:
            if item[0] == "c":
                p1, p4 = item[1], item[4]
                out.append(((p1.x + p4.x) / 2, (p1.y + p4.y) / 2, math.dist((p1.x, p1.y), (p4.x, p4.y))))
    return out


def covered(a, ux, uy, L, lines, band, parallel):
    """Stretches of a side [lo, hi] (pt along it) that the given lines cover."""
    cover = []
    for p, q in lines:
        sl = math.dist(p, q)
        if sl < 1e-6:
            continue
        if parallel:
            cos = abs((q[0] - p[0]) * ux + (q[1] - p[1]) * uy) / sl
            if cos < math.cos(math.radians(ANGLE_DEG)):
                continue
        off = [abs((r[0] - a[0]) * uy - (r[1] - a[1]) * ux) for r in (p, q)]
        if max(off) > band:
            continue
        t = sorted(((r[0] - a[0]) * ux + (r[1] - a[1]) * uy) for r in (p, q))
        lo, hi = max(t[0], 0.0), min(t[1], L)
        if hi > lo:
            cover.append((lo, hi))
    return cover


def plan_words(page, pdf_path=None, index=None):
    """[(x, y, text)] in PDF points (unrotated): the page's own words, plus
    the notes OCR reads where the text is drawn as lines."""
    out = [((w[0] + w[2]) / 2, (w[1] + w[3]) / 2, w[4].upper()) for w in page.get_text("words")]
    if pdf_path is not None and index is not None:
        from embodied_carbon import ocr  # optional: skipped when OCR isn't installed

        try:
            lines = ocr.page_lines(pdf_path, index)
        except Exception:
            lines = []
        back = page.derotation_matrix
        for text, rect in lines:
            c = ((rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2)
            p = pymupdf.Point(*c) * back
            out.append((p.x, p.y, text))
    return out


def size_labels(words, reach_pt):
    """Size labels on the plan ("24x48", "96x84") and what the nearest note
    says they are ("WINDOW", "GARAGE DOOR"): (x, y, width_mm, height_mm, kind)."""
    out = []
    for x, y, text in words:
        m = SIZE.match(text.replace(" ", ""))
        if not m:
            continue
        kind = None
        best = reach_pt
        for x2, y2, t2 in words:
            kw = "garage" if "GARAGE" in t2 else "door" if "DOOR" in t2 else "window" if "WINDOW" in t2 else None
            d = math.dist((x, y), (x2, y2))
            if kw and d < best:
                kind, best = kw, d
        out.append((x, y, int(m[1]) * INCH_MM, int(m[2]) * INCH_MM, kind))
    return out


def wall_openings(page, outline_pt, segments, mm_per_pt, pdf_path=None, index=None):
    """Each gap in the wall along the outline: kind (window, door, garage),
    its two ends in PDF points, height and sill (from a size label like
    "24x48 WINDOW" when there is one, else typical).
    Walls drawn hatched: gaps in the hatching. Walls drawn as heavy lines:
    gaps in those lines."""
    band = BAND_MM / mm_per_pt
    found = []
    swings = labels = None
    hatch = hatch_marks(page)
    for a, b in outline_sides(outline_pt, 2 * MIN_GAP_MM / mm_per_pt):
        L = math.dist(a, b)
        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        cover = covered(a, ux, uy, L, hatch, band, parallel=False)
        if len(cover) < 10:  # not hatched: the heavy wall lines
            cover = covered(a, ux, uy, L, segments, band, parallel=True)
        if not cover:
            continue  # nothing drawn along this side: can't tell
        cover.sort()
        merged = [list(cover[0])]
        for lo, hi in cover[1:]:
            if lo <= merged[-1][1] + 1e-6:
                merged[-1][1] = max(merged[-1][1], hi)
            else:
                merged.append([lo, hi])
        # small islands inside a gap are window marks (sill ticks, frame boxes), not wall
        island = ISLAND_MM / mm_per_pt
        solid = [m for k, m in enumerate(merged) if m[1] - m[0] >= island or k in (0, len(merged) - 1)]
        for (_, g0), (g1, _) in zip(solid, solid[1:]):
            gap_mm = (g1 - g0) * mm_per_pt
            if not MIN_GAP_MM <= gap_mm <= MAX_GAP_MM:
                continue
            if swings is None:
                swings = door_swings(page)
                labels = size_labels(plan_words(page, pdf_path, index), 600 / mm_per_pt)
            mid = (a[0] + ux * (g0 + g1) / 2, a[1] + uy * (g0 + g1) / 2)
            # the nearest size label, if it fits this gap (or a row of equal ones)
            label = min(
                (lb for lb in labels if math.dist(mid, lb[:2]) * mm_per_pt < LABEL_MM + gap_mm / 2),
                key=lambda lb: math.dist(mid, lb[:2]),
                default=None,
            )
            # several size labels along one gap: a row of openings with posts
            # between them (posts are too thin to show as wall). One opening per
            # label, centred where the label sits.
            row = sorted(
                (t, lb)
                for lb in labels
                for t in [(lb[0] - a[0]) * ux + (lb[1] - a[1]) * uy]
                if g0 <= t <= g1 and abs((lb[0] - a[0]) * uy - (lb[1] - a[1]) * ux) * mm_per_pt < LABEL_MM
            )
            if len(row) >= 2:
                for t, lb in row:
                    half = lb[2] / mm_per_pt / 2
                    s0, s1 = max(g0, t - half), min(g1, t + half)
                    kind = lb[4] or "window"
                    height = lb[3] / 1000
                    found.append(
                        {
                            "kind": kind,
                            "pt": [(a[0] + ux * s0, a[1] + uy * s0), (a[0] + ux * s1, a[1] + uy * s1)],
                            "height_m": round(height, 3),
                            "sill_m": round(0.0 if kind != "window" else max(HEAD_M - height, 0.3), 3),
                            "height_read": True,
                        }
                    )
                continue
            n = 1
            if label:
                n = max(1, round(gap_mm / label[2]))
                # one opening may be drawn a little off its nominal size; a row must match closely
                if abs(gap_mm / n - label[2]) > (0.25 if n == 1 else 0.12) * label[2]:
                    label, n = None, 1
            step = (g1 - g0) / n
            for j in range(n):
                s0, s1 = g0 + j * step, g0 + (j + 1) * step
                p0 = (a[0] + ux * s0, a[1] + uy * s0)
                p1 = (a[0] + ux * s1, a[1] + uy * s1)
                m = ((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2)
                width = s1 - s0
                swing = any(
                    math.dist(m, (x, y)) < 1.2 * width and 0.5 * width < chord < 2.2 * width
                    for x, y, chord in swings
                )
                if swing and label and label[4] == "window":
                    label = None  # a door swing beats a window label next to it
                kind = (label and label[4]) or ("door" if swing else "window")
                if label:
                    height, said = label[3] / 1000, True
                else:
                    height, said = {"window": WINDOW_H_M, "door": DOOR_H_M, "garage": GARAGE_H_M}[kind], False
                sill = 0.0 if kind != "window" else max(HEAD_M - height, 0.3)
                found.append(
                    {
                        "kind": kind,
                        "pt": [p0, p1],
                        "height_m": round(height, 3),
                        "sill_m": round(sill, 3),
                        "height_read": said,  # False: typical height, not on the plan
                    }
                )
    return found
