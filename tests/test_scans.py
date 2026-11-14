"""Scanned (picture-only) drawing sets: each sheet is rebuilt as a vector
sheet (OCR text + traced lines) so the normal takeoff can read it.

The small tests build a scan from a drawn test sheet; the slow one scans
a Toronto public set (scripts/get_public_sets.py) and compares the result
with the vector original."""

from pathlib import Path

import numpy as np
import pymupdf
import pytest

from embodied_carbon import ocr, scans

PUBLIC = Path(__file__).resolve().parents[1] / "data/raw/public"


def vector_sheet():
    """A tabloid sheet: a 36' x 16' house at 1/4" = 1'-0" with heavy walls,
    a few thin lines, a note, and a title block."""
    doc = pymupdf.open()
    page = doc.new_page(width=1224, height=792)
    s = page.new_shape()
    x0, y0 = 200, 200
    w, h = 36 * 0.25 * 72, 16 * 0.25 * 72  # feet x (1/4 in per ft) x 72 pt per in
    for a, b in (((x0, y0), (x0 + w, y0)), ((x0 + w, y0), (x0 + w, y0 + h)),
                 ((x0 + w, y0 + h), (x0, y0 + h)), ((x0, y0 + h), (x0, y0))):
        s.draw_line(a, b)
    s.finish(color=(0, 0, 0), width=1.4)
    for k in range(1, 6):  # furniture, dimension and grid lines, thin
        s.draw_line((x0 + 20, y0 + 20 * k), (x0 + 200, y0 + 20 * k))
    s.draw_line((x0, y0 - 40), (x0 + w, y0 - 40))
    s.finish(color=(0, 0, 0), width=0.36)
    s.commit()
    page.insert_text((x0 + w / 2 - 15, y0 - 44), "36'-0\"", fontsize=9)
    page.insert_text((x0 + 40, y0 + h / 2), "KITCHEN", fontsize=12)
    page.insert_text((1000, 700), "SCALE: 1/4\"=1'-0\"", fontsize=10)
    return doc


def scan_of(doc, dpi=200):
    """Picture-only copy of a document, like a scanner makes."""
    out = pymupdf.open()
    for page in doc:
        pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY)
        new = out.new_page(width=page.rect.width, height=page.rect.height)
        new.insert_image(new.rect, stream=pix.tobytes("png"))
    return out


def test_scanned_sheets_are_told_apart():
    doc = vector_sheet()
    scan = scan_of(doc)
    assert not scans.scanned(doc[0])
    assert scans.scanned(scan[0])


def test_vector_set_is_used_as_it_is(tmp_path):
    path = tmp_path / "vector.pdf"
    vector_sheet().save(path)
    assert scans.vectorize(path) == str(path)
    assert scans.scanned_pages(path) == []


def test_traced_lines_keep_wall_weight_heaviest():
    page = scan_of(vector_sheet())[0]
    gray = scans.page_image(page)
    lines = scans.trace_lines(gray)
    by_weight = {}
    for x0, y0, x1, y1, weight in lines:
        length = abs(x1 - x0) + abs(y1 - y0)
        by_weight[round(weight, 2)] = by_weight.get(round(weight, 2), 0) + length
    heaviest = max(by_weight)
    walls = [ln for ln in lines if round(ln[4], 2) == heaviest]
    # the four walls, each about its drawn length (36' and 16' at 1/4")
    lengths = sorted(round((abs(a - c) + abs(b - d)) * 72 / scans.DPI) for a, b, c, d, _ in walls)
    assert len(walls) == 4
    assert lengths[-1] == pytest.approx(648, abs=6)
    assert lengths[0] == pytest.approx(288, abs=6)
    # thin lines are traced too, lighter
    assert len(lines) >= 10


def test_weights_snap_to_common_values():
    weights = [1.0, 1.05, 0.97, 3.0, 3.1, 2.9]
    snapped = scans.snap_weights(weights, [100] * 6)
    assert len(set(np.round(snapped, 3))) == 2


def test_skew_is_found_and_taken_out():
    import cv2

    gray = scans.page_image(scan_of(vector_sheet())[0])
    h, w = gray.shape
    turned = cv2.warpAffine(
        gray, cv2.getRotationMatrix2D((w / 2, h / 2), 1.0, 1.0), (w, h), borderValue=255
    )
    skew = scans.skew_degrees(scans.ink(turned))
    assert skew == pytest.approx(-1.0, abs=0.15)  # the turn that undoes it
    back = scans.straighten(turned, skew)
    assert abs(scans.skew_degrees(scans.ink(back))) < 0.15


def test_dimensions_read_as_one_word():
    assert scans.tidy("14' - 10\"") == "14'-10\""
    assert scans.tidy("36'") == "36'"


def test_sideways_pieces_joined():
    words = [
        ("ELEVATIONS", (3218, 902, 3306, 1469), True),
        ("(OPTION 1)", (3214, 439, 3311, 904), True),
        ("KITCHEN", (100, 100, 300, 130), False),
    ]
    joined = scans._join_sideways(words)
    assert ("ELEVATIONS (OPTION 1)", (3214, 439, 3311, 1469), True) in joined
    assert len(joined) == 2


def test_grey_scan_evened_out():
    gray = np.full((100, 100), 225, np.uint8)
    gray[40:45, :] = 60  # faded ink on grey paper
    even = scans.even_out(gray)
    assert even[0, 0] == 255 and even[42, 50] == 0
    clean = np.full((100, 100), 255, np.uint8)
    clean[40:45, :] = 0
    assert scans.even_out(clean) is clean


def test_notes_come_out_column_by_column():
    words = [
        ("FOOTINGS SHALL BE MINIMUM 20MPA", (100, 100, 400, 110), False),
        ("ROOF VENTS SHALL BE", (600, 100, 800, 110), False),
        ("AND 48\" (1200MM) BELOW GRADE.", (101, 115, 400, 125), False),
        ("UNIFORMLY DISTRIBUTED", (601, 115, 800, 125), False),
    ]
    order = [w[0] for w in scans.reading_order(words)]
    assert order.index("AND 48\" (1200MM) BELOW GRADE.") == 1


def test_plans_and_notes_read_before_site_and_services():
    def words(*texts):
        return [(t, (0, 0, 10, 10), False) for t in texts]

    assert scans.priority(words("FLOOR PLAN", "A3")) == 0
    assert scans.priority(words("BUILDING SECTION")) == 1
    assert scans.priority(words("SITE PLAN")) == 4
    assert scans.priority(words("MECHANICAL", "M1")) == 4
    assert scans.priority(words("A9")) == 3


def test_partial_pages_are_recorded(tmp_path):
    doc = pymupdf.open()
    doc.new_page()
    doc.set_metadata({"keywords": scans.MARK, "subject": "pages 0,1,2; partial 2"})
    path = tmp_path / "rebuilt.pdf"
    doc.save(path)
    assert scans.scan_info(path) == {"pages": [0, 1, 2], "partial": [2]}


@pytest.mark.skipif(not ocr.available(), reason="OCR not installed")
def test_scan_rebuilt_with_text_and_lines(tmp_path):
    path = tmp_path / "scan.pdf"
    scan_of(vector_sheet()).save(path)
    rebuilt = scans.vectorize(path)
    assert rebuilt != str(path)
    assert scans.scanned_pages(rebuilt) == [0]
    page = pymupdf.open(rebuilt)[0]
    text = page.get_text().upper()
    assert "KITCHEN" in text and "SCALE" in text
    words = [w[4] for w in page.get_text("words")]
    assert "36'-0\"" in words
    assert len(page.get_drawings()) >= 10
    # the scan's own picture is kept, for the plan images
    assert page.get_images()
    # read once: the takeoff's own OCR of drawn notes skips rebuilt sheets
    assert not ocr.drawn_text(page)
    assert any("KITCHEN" in t for t, _ in ocr.page_lines(rebuilt, 0))


@pytest.mark.slow
@pytest.mark.skipif(not ocr.available(), reason="OCR not installed")
def test_scanned_toronto_set_matches_vector(tmp_path):
    from embodied_carbon.report import build_report

    src = PUBLIC / "toronto/9671-G2H-0.pdf"
    if not src.exists():
        pytest.skip("public sets not downloaded (scripts/get_public_sets.py)")
    path = tmp_path / "9671-G2H-0-scan.pdf"
    scan_of(pymupdf.open(src)).save(path)
    ours = build_report(str(path), "rules")
    vector = build_report(str(src), "rules")
    assert ours["scanned_pages"] == list(range(1, 14))
    assert "scans" in ours["notes"][0]
    assert ours["floor_area_m2"] == pytest.approx(vector["floor_area_m2"], rel=0.05)
    assert ours["total_kg"] == pytest.approx(vector["total_kg"], rel=0.10)
