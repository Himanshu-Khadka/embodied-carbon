"""Read drawing sets that are scans (pictures of sheets), not vector PDFs.

A scanned or image-only PDF has no lines and no text for the takeoff to
read, only a picture per sheet. Here each such sheet is rebuilt as a
vector sheet the normal takeoff can read:

- text: read off the picture by RapidOCR (free local OCR, Apache 2.0),
  sideways text too, and written back as invisible text at the same spot,
  so title blocks, schedules, notes and written dimensions read as usual;
- lines: straight dark strokes traced from the picture and drawn back as
  vector lines at their measured weight, so the heavy wall lines, hatching
  and dimension lines are found the same way as on a CAD export;
- the original picture goes on top, so plan images look like the scan.

Scale then comes from the sheet's written scale or, failing that, from the
written dimensions paired with their dimension lines (concrete.py,
walls.calibrate), exactly as for vector sets. Everything measured off a scan
is noted as such in the result. Sheets that already have vector content are
copied unchanged. The rebuilt copy is cached by the file's hash.
"""

import hashlib
import math
import os
import re
import time
from pathlib import Path

import numpy as np
import pymupdf

from embodied_carbon import ocr

CACHE_DIR = Path(__file__).resolve().parents[2] / "data/out/cache/scans"
DPI = 200  # scans are usually made at 200-300 dpi; more only slows OCR
MARK = ocr.SCAN_MARK  # in the copy's metadata
MIN_LINE_IN = 0.12  # shorter dark runs are letters, not lines (3 mm)
MAX_SKEW_DEG = 3.0
TILE_PX, OVERLAP_PX = 2000, 400  # the OCR model reads up to 2000 px a side
DET_SCALE = 0.67  # text is found on a 2/3 size copy: twice as fast, same words


def scanned(page):
    """True for a sheet that is only a picture: next to no text or vector
    lines, and an image covering most of the page."""
    if len(page.get_text("words")) > 30 or len(page.get_drawings()) > 50:
        return False
    covered = 0.0
    for info in page.get_image_info():
        covered = max(covered, (pymupdf.Rect(info["bbox"]) & page.rect).get_area())
    return covered > 0.5 * page.rect.get_area()


def rebuilt(doc):
    """True for a copy this module made."""
    return MARK in (doc.metadata or {}).get("keywords", "")


# ---------------------------------------------------------------- picture


def page_image(page, dpi=DPI):
    """The sheet as a grayscale array, at dpi."""
    pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY)
    return np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.h, pix.w).copy()


def ink(gray):
    """Dark pixels (True) of a scan: anything clearly darker than the paper.
    Fine lines come out light grey in a scan, so the cut-off is close to
    the paper's own shade (the most common one, paper being most of a
    sheet)."""
    paper = float(np.median(gray))
    return gray < min(paper - 35, 215)


def skew_degrees(dark, dpi=DPI):
    """How far the sheet is turned on the scanner, from its long straight
    lines (most drawing lines are square to the sheet). 0 if unsure."""
    import cv2

    # long lines only, found on a quarter-size copy (quick on big sheets)
    small = cv2.resize(dark.astype(np.uint8) * 255, None, fx=0.25, fy=0.25,
                       interpolation=cv2.INTER_AREA)
    small = (small > 60).astype(np.uint8) * 255
    found = cv2.HoughLinesP(
        small, 1, math.pi / 3600, threshold=100,
        minLineLength=int(1.5 * dpi / 4), maxLineGap=2,
    )
    if found is None:
        return 0.0
    angles = []
    for x0, y0, x1, y1 in found.reshape(-1, 4):
        a = math.degrees(math.atan2(y1 - y0, x1 - x0))
        a = (a + 45) % 90 - 45  # vertical lines count as horizontal ones
        if abs(a) <= MAX_SKEW_DEG:
            angles.append(a)
    if len(angles) < 5:
        return 0.0
    return float(np.median(angles))


def straighten(gray, degrees):
    import cv2

    if abs(degrees) < 0.05:
        return gray
    h, w = gray.shape
    m = cv2.getRotationMatrix2D((w / 2, h / 2), degrees, 1.0)
    return cv2.warpAffine(
        gray, m, (w, h), flags=cv2.INTER_LINEAR, borderValue=255
    )


# ------------------------------------------------------------------ lines


def _runs(mask, shade, min_len):
    """Horizontal strokes in a mask: (x0, x1, y_centre, weight) in px.
    The weight is the stroke's ink: how dark it is summed across it, which
    gives a fine line's true width even when the scan blurs it over three
    pixels. Each connected stroke is cut where its thickness changes, so a
    thin line running into a thick wall gives two lines."""
    import cv2

    count, labels, stats, _ = cv2.connectedComponentsWithStats(
        mask.astype(np.uint8), connectivity=8
    )
    out = []
    for i in range(1, count):
        x, y, w, h, _ = stats[i]
        if w < min_len or w > 0.85 * mask.shape[1]:
            # the sheet border and title-block edges run almost the full
            # sheet; no plan line does. Left out so the border's weight
            # can't pass for the wall weight.
            continue
        crop = labels[y : y + h, x : x + w] == i
        thick = crop.sum(axis=0).astype(float)
        rows = np.arange(h)[:, None]
        with np.errstate(invalid="ignore", divide="ignore"):
            centre = (crop * rows).sum(axis=0) / thick
        # ink across the stroke, two pixels of blur either side included
        top, bottom = max(y - 2, 0), min(y + h + 2, mask.shape[0])
        near = np.zeros((bottom - top, w), bool)
        near[y - top : y - top + h] = crop
        for _ in range(2):
            near[1:] |= near[:-1].copy()
            near[:-1] |= near[1:].copy()
        ink_px = (shade[top:bottom, x : x + w] * near).sum(axis=0)
        # smoothed, so scan noise doesn't cut the stroke up
        k = 7
        windows = np.lib.stride_tricks.sliding_window_view
        smooth = np.median(windows(np.pad(thick, k // 2, mode="edge"), k), axis=1)
        heavy = np.median(windows(np.pad(ink_px, k // 2, mode="edge"), k), axis=1)
        start = 0
        for j in range(1, w + 1):
            if j < w and (
                abs(smooth[j] - smooth[start]) <= max(1.0, 0.3 * smooth[start])
                and abs(heavy[j] - heavy[start]) <= max(0.4, 0.25 * heavy[start])
            ):
                continue
            if j - start >= min_len:
                part = slice(start, j)
                weight = float(np.median(ink_px[part]))
                if weight > 0:
                    out.append(
                        (x + start, x + j, y + float(np.nanmedian(centre[part])), weight)
                    )
            start = j
    return out


def snap_weights(weights, lengths):
    """Line weights grouped the way a CAD file has them: a scan gives every
    line a slightly different weight, so each is moved to the nearest
    common weight on the sheet (peaks of the length-weighted spread). The
    wall rule looks for one weight drawing much of the plan."""
    weights = np.asarray(weights, float)
    if not len(weights):
        return weights
    logs = np.log(np.clip(weights, 0.2, 200))
    step = 0.05
    edges = np.arange(logs.min() - 2 * step, logs.max() + 3 * step, step)
    hist, _ = np.histogram(logs, edges, weights=lengths)
    kernel = np.array([1, 2, 3, 2, 1], float)
    smooth = np.convolve(hist, kernel / kernel.sum(), mode="same")
    peaks = [
        (edges[i] + edges[i + 1]) / 2
        for i in range(1, len(smooth) - 1)
        if smooth[i] > 0 and smooth[i] >= smooth[i - 1] and smooth[i] > smooth[i + 1]
    ]
    if not peaks:
        return weights
    peaks = np.array(peaks)
    nearest = np.abs(logs[:, None] - peaks[None, :]).argmin(axis=1)
    return np.exp(peaks[nearest])


def shade(gray):
    """How dark each pixel is, 0 (paper) to 1 (the scan's black)."""
    paper = float(np.median(gray))
    dark = gray[gray < paper - 35]
    black = float(np.percentile(dark, 2)) if dark.size else 0.0
    return np.clip((paper - gray.astype(float)) / max(paper - black, 1.0), 0, 1)


def trace_lines(gray, dpi=DPI, text_boxes=()):
    """Straight strokes of a scanned sheet, in px:
    [(x0, y0, x1, y1, weight)]. Square lines by run tracing (weight = ink
    across the line, snapped to the sheet's common weights); sloped lines
    (roofs, hatching) by a Hough transform on what's left, with text
    blanked out first."""
    import cv2

    dark = ink(gray)
    tone = shade(gray)
    min_len = max(int(MIN_LINE_IN * dpi), 8)
    u8 = dark.astype(np.uint8)
    horizontal = cv2.morphologyEx(
        u8, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (min_len, 1))
    )
    vertical = cv2.morphologyEx(
        u8, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, min_len))
    )
    square = [(x0, y, x1, y, t) for x0, x1, y, t in _runs(horizontal, tone, min_len)]
    square += [
        (y, x0, y, x1, t) for x0, x1, y, t in _runs(vertical.T, tone.T, min_len)
    ]

    def in_text(x0, y0, x1, y1):
        return any(
            b[0] - 2 <= min(x0, x1) and max(x0, x1) <= b[2] + 2
            and b[1] - 2 <= min(y0, y1) and max(y0, y1) <= b[3] + 2
            for b in text_boxes
        )

    # strokes of big letters (sheet titles) are straight too; drop those
    # that lie wholly inside text the OCR read
    lines = [line for line in square if not in_text(*line[:4])]

    rest = u8.copy()
    grown = cv2.dilate(horizontal | vertical, np.ones((3, 3), np.uint8))
    rest[grown > 0] = 0
    for x0, y0, x1, y1 in text_boxes:
        rest[int(y0) : int(y1) + 1, int(x0) : int(x1) + 1] = 0
    sloped = cv2.HoughLinesP(
        rest * 255, 1, math.pi / 360, threshold=12,
        minLineLength=max(int(0.06 * dpi), 8), maxLineGap=2,
    )
    for x0, y0, x1, y1 in [] if sloped is None else sloped.reshape(-1, 4):
        angle = math.degrees(math.atan2(y1 - y0, x1 - x0)) % 180
        if min(angle % 90, 90 - angle % 90) < 4:
            continue  # square bits left over from thick lines
        lines.append((float(x0), float(y0), float(x1), float(y1), 1.0))
    if lines:
        weights = snap_weights(
            [w for *_, w in lines], [math.dist(a[:2], a[2:4]) for a in lines]
        )
        lines = [(*line[:4], float(w)) for line, w in zip(lines, weights)]
    return lines


# ------------------------------------------------------------------- text

FEET_INCHES = re.compile(r"(\d+)\s*['’]\s*-?\s*(\d+(?:\s+\d+/\d+)?)\s*[\"”]")


def tidy(text):
    """OCR text, cleaned like drawn notes, with dimensions joined into one
    word (14' - 10" -> 14'-10") so they read as dimensions."""
    text = ocr.clean(text)
    return FEET_INCHES.sub(lambda m: f"{m.group(1)}'-{m.group(2)}\"", text)


def _find_text(engine, gray, scale):
    """Boxes (4 corners, px of gray) around the text, from the OCR's text
    finder run on a copy shrunk by scale. Prepared here in one channel of
    float32 (the OCR's own preparation works in float64 on three channels
    and took longer than the finding)."""
    import cv2

    height, width = gray.shape
    h = max(32, int(round(height * scale / 32)) * 32)
    w = max(32, int(round(width * scale / 32)) * 32)
    small = cv2.resize(gray, (w, h), interpolation=cv2.INTER_AREA)
    x = small.astype(np.float32) * np.float32(2 / 255) - np.float32(1)
    blob = np.ascontiguousarray(np.repeat(x[None, None], 3, axis=1))
    det = engine.text_det
    preds = det.infer(blob)[0]
    shape = (int(round(height * scale)), int(round(width * scale)))
    boxes, _ = det.postprocess_op(preds, shape)
    boxes = det.filter_tag_det_res(boxes, shape)
    if boxes is None or len(boxes) == 0:
        return np.zeros((0, 4, 2), np.float32)
    return np.asarray(boxes, dtype=np.float32) / scale


# Thin letters leave wider gaps beside them, so a word gap next to one has
# to be wider: x letter height needed for a space.
GAP_NEXT_TO = {**dict.fromkeys("1/.,:;!|'\"", 0.6), **dict.fromkeys("I()[]-", 0.45)}


def _spaced(text, info, crop):
    """Put back the spaces the OCR drops in dense notes
    ("FOOTINGSSHALLBEMINIMUM20MPA"): a blank run across the line at least
    0.3 of the letter height wide is a word gap (letters sit closer; next to
    a thin letter like 1 or / it takes more, GAP_NEXT_TO). The
    OCR's own decoding columns tell which two letters the gap falls between."""
    try:
        columns, chars = info[0], [c for w in info[1] for c in w]
        cols = [c for w in info[2] for c in w]
    except (IndexError, TypeError):
        return text
    if len(chars) != len(cols) or len(chars) < 2:
        return text
    gray = crop.mean(axis=2) if crop.ndim == 3 else crop
    dark = gray < float(np.median(gray)) - 60
    # the band of rows holding this line (bits of the lines above and
    # below often sit in the crop too)
    rows = list(dark.sum(axis=1) > 0.02 * dark.shape[1]) + [False]
    bands, start = [], None
    for y, on in enumerate(rows):
        if on and start is None:
            start = y
        elif not on and start is not None:
            bands.append((start, y))
            start = None
    if not bands:
        return text
    middle = dark.shape[0] / 2
    y0, y1 = max(bands, key=lambda b: (b[1] - b[0]) - abs((b[0] + b[1]) / 2 - middle))
    if y1 - y0 < 4:
        return text
    ink = dark[y0:y1].any(axis=0)
    width = len(ink)
    after, run = set(), 0
    for x, on in enumerate(ink):
        if not on:
            run += 1
            continue
        if run >= 0.3 * (y1 - y0) and x - run > 0:
            at = (x - run / 2) / width * columns
            for i in range(len(cols) - 1):
                if cols[i] < at < cols[i + 1]:
                    need = max(GAP_NEXT_TO.get(chars[i], 0.3), GAP_NEXT_TO.get(chars[i + 1], 0.3))
                    if chars[i] != " " and chars[i + 1] != " " and run >= need * (y1 - y0):
                        after.add(i)
                    break
        run = 0
    if not after:
        return text
    spaced = "".join(c + (" " if i in after else "") for i, c in enumerate(chars))
    return re.sub(r"(\d) ([\"'])", r"\1\2", spaced)  # 1/2 " -> 1/2"


def _read(image, det_scale=1.0, min_size_px=0):
    """[(text, (x0, y0, x1, y1) px, confidence)] in one image. Text is found
    on a copy shrunk by det_scale (finding is the slow step and works on
    smaller letters than reading does) and read off the full-size image.
    Boxes thinner than min_size_px are skipped before reading."""

    engine = ocr._engine()
    boxes = _find_text(engine, image, det_scale)
    if not len(boxes):
        return []
    rgb = np.stack([image] * 3, axis=-1)
    if min_size_px:
        sizes = [min(np.ptp(b[:, 0]), np.ptp(b[:, 1])) for b in boxes]
        boxes = boxes[[i for i, size in enumerate(sizes) if size >= min_size_px]]
        if not len(boxes):
            return []
    boxes = engine.sorted_boxes(boxes)
    crops = engine.get_crop_img_list(rgb, boxes)
    crops, _, _ = engine.text_cls(crops)
    read, _ = engine.text_rec(crops, return_word_box=True)
    found = []
    for box, crop, (text, confidence, info) in zip(boxes, crops, read):
        if float(confidence) < ocr.MIN_CONFIDENCE or not text.strip():
            continue
        text = _spaced(text, info, crop)
        rect = (float(box[:, 0].min()), float(box[:, 1].min()),
                float(box[:, 0].max()), float(box[:, 1].max()))
        found.append((text, rect, float(confidence)))
    return found


def _ocr_tiles(gray):
    """[(text, (x0, y0, x1, y1) px, confidence)] read off the whole picture
    in overlapping tiles (the model shrinks big images and loses notes)."""
    height, width = gray.shape
    step = TILE_PX - OVERLAP_PX
    found = []
    for top in range(0, max(height - OVERLAP_PX, 1), step):
        for left in range(0, max(width - OVERLAP_PX, 1), step):
            tile = gray[top : top + TILE_PX, left : left + TILE_PX]
            if tile.min() > 200:
                continue  # blank paper
            for text, (x0, y0, x1, y1), confidence in _read(tile, DET_SCALE):
                found.append((text, (x0 + left, y0 + top, x1 + left, y1 + top), confidence))
    return _drop_repeats(found)


def _big_text(gray, dpi=DPI):
    """Big lettering in the title-block strips (right and bottom edges, where
    the sheet title is), read again at half size: the OCR reads big letters
    better small, and a title it cut short in the full-size pass
    ("ECIFICATIONS") comes out whole. Only text over 6 mm tall is read."""
    height, width = gray.shape
    found = []
    for left, top in ((int(width * 0.85), 0), (0, int(height * 0.85))):
        strip = np.ascontiguousarray(gray[top::2, left::2])
        if strip.size == 0 or strip.min() > 200:
            continue
        big = 6 / 25.4 * dpi / 2  # 6 mm, in half-size pixels
        for text, (x0, y0, x1, y1), confidence in _read(strip, 1.0, big):
            rect = (left + 2 * x0, top + 2 * y0, left + 2 * x1, top + 2 * y1)
            found.append((text, rect, confidence))
    return found


def _overlap(a, b):
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    area = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return w * h / area if area > 0 else 0.0


def _drop_repeats(found):
    """A note cut by one tile's edge is whole in the next: keep the longer
    reading where two overlap."""
    kept = []
    for text, rect, conf in sorted(found, key=lambda f: -len(f[0])):
        if any(_overlap(rect, r) > 0.5 for _, r, _ in kept):
            continue
        kept.append((text, rect, conf))
    return kept


def read_text(gray, full=True):
    """Text on a scanned sheet: [(text, (x0, y0, x1, y1) px, sideways)].
    The OCR turns tall boxes a quarter turn before reading them, so
    sideways text (vertical dimensions, sheet titles up the edge) is read
    in the same pass; it is marked by its box being taller than wide.
    full=False reads only the big lettering at the edges (sheet title and
    number), which is quick."""
    if not ocr.available():
        return []
    found = _big_text(gray)
    if full:
        found = _drop_repeats(_ocr_tiles(gray) + found)
    out = []
    for text, (x0, y0, x1, y1), _ in found:
        sideways = (y1 - y0) > 1.5 * (x1 - x0) and len(text) > 1
        out.append((tidy(text), (x0, y0, x1, y1), sideways))
    return _join_sideways(out)


def _join_sideways(words):
    """The OCR splits a long sideways line at wide letter gaps ("ELEVATIONS"
    and "(OPTION 1)" for a sheet title up the edge): join pieces in the same
    column whose ends nearly touch, reading bottom to top."""
    upright = [w for w in words if not w[2]]
    pieces = sorted((w for w in words if w[2]), key=lambda w: -w[1][3])
    joined = []
    for text, (x0, y0, x1, y1), _ in pieces:
        size = x1 - x0
        for k, (t, r, _) in enumerate(joined):
            same_column = abs((r[0] + r[2]) - (x0 + x1)) / 2 < 0.3 * size and (
                abs((r[2] - r[0]) - size) < 0.3 * size
            )
            if same_column and -0.8 * size <= r[1] - y1 < 1.5 * size:
                joined[k] = (f"{t} {text}", (min(r[0], x0), y0, max(r[2], x1), r[3]), True)
                break
        else:
            joined.append((text, (x0, y0, x1, y1), True))
    return upright + joined


# ---------------------------------------------------------------- rebuild


def _put_text(shape, text, rect, sideways):
    """Invisible text filling rect (in points), so words land where they
    were drawn."""
    size = (rect.width if sideways else rect.height) * 0.85
    length = pymupdf.get_text_length(text, fontname="helv", fontsize=size)
    span = rect.height if sideways else rect.width
    if size < 1 or length <= 0:
        return
    stretch = pymupdf.Matrix(span / length, 1)
    if sideways:
        # reads bottom to top: baseline on the right edge, going up
        start = pymupdf.Point(rect.x1 - 0.2 * rect.width, rect.y1)
        shape.insert_text(start, text, fontsize=size, fontname="helv", rotate=90,
                          render_mode=3, morph=(start, stretch))
    else:
        start = pymupdf.Point(rect.x0, rect.y1 - 0.2 * rect.height)
        shape.insert_text(start, text, fontsize=size, fontname="helv",
                          render_mode=3, morph=(start, stretch))


def weight_pt(weight_px, dpi=DPI):
    """Line weight in points from the traced weight in pixels."""
    return round(weight_px * 72 / dpi, 2)


def even_out(gray):
    """Stretch the scan's tones so the paper is white and the ink black: grey
    paper and faded ink read much worse by OCR (10 of 11 wall notes read
    after this on a grey, noisy test scan, 7 before)."""
    ink_level = float(np.percentile(gray, 1))
    paper = float(np.median(gray))
    if paper - ink_level < 40 or (paper > 250 and ink_level < 10):
        return gray  # blank, or already black on white
    scaled = (gray.astype(np.float32) - ink_level) * (255 / (paper - ink_level))
    return np.clip(scaled, 0, 255).astype(np.uint8)


def picture(page, skew=None, dpi=DPI):
    """The scanned sheet as a straightened grayscale array, and its skew
    (found here unless given)."""
    gray = even_out(page_image(page, dpi))
    if skew is None:
        skew = skew_degrees(ink(gray), dpi)
    return straighten(gray, skew), skew


def read_page(page, skew=None, full=True, dpi=DPI):
    """What a scanned sheet holds: its text and traced lines, in px."""
    gray, skew = picture(page, skew, dpi)
    words = read_text(gray, full)
    lines = trace_lines(gray, dpi, [r for _, r, _ in words])
    return {"words": words, "lines": lines, "skew": skew, "full": full}


def reading_order(words):
    """Words in the order a page's text should come out: column by column
    (lines whose left edges line up, left to right), top to bottom within a
    column. Notes on drawings are set in columns, and a note running onto
    its next line must read on, not jump to the next column's line."""
    columns = []  # [left edge, [words]]
    for word in sorted(words, key=lambda w: (w[1][0], w[1][1])):
        x0, y0, x1, y1 = word[1]
        size = min(x1 - x0, y1 - y0)
        for column in columns:
            if abs(column[0] - x0) <= 1.5 * size:
                column[1].append(word)
                break
        else:
            columns.append([x0, [word]])
    columns.sort(key=lambda c: c[0])
    return [w for _, col in columns for w in sorted(col, key=lambda w: w[1][1])]


def add_page(out, page, found, dpi=DPI):
    """Add the vector copy of a scanned page to out: traced lines, the text
    as invisible words, and the straightened scan on top."""
    gray, _ = picture(page, found["skew"], dpi)
    kx = page.rect.width / gray.shape[1]  # px -> pt; the picture fills the page
    ky = page.rect.height / gray.shape[0]
    new = out.new_page(width=page.rect.width, height=page.rect.height)
    shape = new.new_shape()
    for x0, y0, x1, y1, t in found["lines"]:
        shape.draw_line((x0 * kx, y0 * ky), (x1 * kx, y1 * ky))
        shape.finish(color=(0, 0, 0), width=weight_pt(t, dpi), closePath=False)
    shape.commit()
    words = new.new_shape()
    for text, (x0, y0, x1, y1), sideways in reading_order(found["words"]):
        _put_text(words, text, pymupdf.Rect(x0 * kx, y0 * ky, x1 * kx, y1 * ky), sideways)
    words.commit()
    pix = pymupdf.Pixmap(pymupdf.csGRAY, gray.shape[1], gray.shape[0], gray.tobytes(), False)
    new.insert_image(new.rect, pixmap=pix, overlay=True)


# Sheets worth reading in full first, by the words in their big title.
# Lower number = sooner. Mechanical, plumbing, electrical and site sheets
# give the takeoff nothing, so they come last.
PRIORITY = (
    (0, ("FLOOR PLAN", "MAIN FLOOR", "GROUND FLOOR", "SECOND FLOOR", "BASEMENT")),
    (1, ("SECTION", "ASSEMBL", "SCHEDULE", "SPECIFICATION", "NOTES", "FOUNDATION")),
    (2, ("ROOF", "ELEVATION", "FRAMING", "STRUCTURAL", "WALL")),
    (4, ("SITE", "MECHANICAL", "PLUMBING", "ELECTRICAL", "LANDSCAPE", "COVER")),
)


def priority(words):
    big = " ".join(t for t, _, _ in words)
    for rank, names in PRIORITY:
        if any(n in big for n in names):
            return rank
    return 3


def budget_s():
    """Seconds allowed for reading scanned sheets in full (EC_SCAN_BUDGET_S,
    default 150): the web app waits 5 minutes for a whole result."""
    try:
        return float(os.environ.get("EC_SCAN_BUDGET_S", "150"))
    except ValueError:
        return 150.0


def scan_info(pdf_path):
    """{"pages": [...], "partial": [...]}: 0-based pages rebuilt from a scan,
    and those of them read only for their title (time ran out). Empty for a
    normal vector set."""
    doc = pymupdf.open(pdf_path)
    try:
        if not rebuilt(doc):
            return {"pages": [], "partial": []}
        subject = doc.metadata.get("subject", "")

        def listed(word):
            found = re.search(word + r" ([\d,]+)", subject)
            return [int(i) for i in found.group(1).split(",")] if found else []

        return {"pages": listed("pages"), "partial": listed("partial")}
    finally:
        doc.close()


def scanned_pages(pdf_path):
    """0-based pages rebuilt from a scan ([] for a normal vector set)."""
    return scan_info(pdf_path)["pages"]


def vectorize(pdf_path):
    """Path of a copy with scanned sheets rebuilt as vector sheets, or
    pdf_path when no sheet is a scan.

    Every scanned sheet first gets a quick read of its big title; then the
    sheets are read in full, plans, sections and notes first, until the
    time budget is spent. Sheets left get their lines and title only, and
    are listed in the copy's metadata (scan_info) for the gap report."""
    doc = pymupdf.open(pdf_path)
    try:
        if rebuilt(doc):
            return str(pdf_path)
        pages = [p.number for p in doc if scanned(p)]
        if not pages:
            return str(pdf_path)
        digest = hashlib.sha256(Path(pdf_path).read_bytes()).hexdigest()[:16]
        fixed = CACHE_DIR / f"{digest}_{Path(pdf_path).name}"
        if fixed.exists():
            return str(fixed)
        start = time.monotonic()
        quick, skews = {}, {}
        for i in pages:
            gray, skews[i] = picture(doc[i])
            quick[i] = priority(read_text(gray, full=False))
        found, partial = {}, []
        for i in sorted(pages, key=lambda i: (quick[i], i)):
            full = time.monotonic() - start < budget_s()
            found[i] = read_page(doc[i], skews[i], full)
            if not full:
                partial.append(i)
        out = pymupdf.open()
        for page in doc:
            if page.number in found:
                add_page(out, page, found[page.number])
            else:
                out.insert_pdf(doc, from_page=page.number, to_page=page.number)
        subject = "pages " + ",".join(str(i) for i in pages)
        if partial:
            subject += "; partial " + ",".join(str(i) for i in sorted(partial))
        out.set_metadata(
            {"keywords": MARK, "subject": subject, "title": doc.metadata.get("title", "") or ""}
        )
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = fixed.with_suffix(".part")
        out.save(tmp, garbage=1, deflate=True)
        tmp.rename(fixed)
        return str(fixed)
    finally:
        doc.close()
