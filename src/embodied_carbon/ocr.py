"""Read notes that are drawn as lines instead of text.

Many CAD offices plot notes in a stroke font (AutoCAD SHX), so the PDF has
no text to pull out, only lines (Toronto's pre-approved suites do this:
the wall, roof and slab build-ups are on the section sheet as drawn
notes). Here the sheet is rendered to an image and read with RapidOCR,
a free local OCR model (Apache 2.0, runs on the CPU, no API).

Only sheets that look like drawn text get read: lots of drawn lines and
little real text. Results are kept per page for the run.
"""

import re
from functools import cache

import numpy as np
import pymupdf

from embodied_carbon.fonts import TEXT_ONLY

DPI = 250  # ~3500 px across a tabloid sheet: notes read reliably, ~4 s a sheet
MIN_CONFIDENCE = 0.6
TILE_PX, OVERLAP_PX = 1400, 200
SCAN_MARK = "carbon-ledger: rebuilt from scan"  # metadata of scans.py copies


def available():
    try:
        import rapidocr_onnxruntime  # noqa: F401
    except ImportError:
        return False
    return True


@cache
def _engine():
    from rapidocr_onnxruntime import RapidOCR

    return RapidOCR()


def from_scan(page):
    """True for a sheet rebuilt from a scanned picture by scans.py."""
    return SCAN_MARK in (page.parent.metadata or {}).get("keywords", "")


def drawn_text(page):
    """True when the sheet's notes are probably drawn as lines: many
    drawings and hardly any real text. Sheets rebuilt from a scan
    (scans.py) were read by OCR already."""
    if from_scan(page):
        return False
    words = len(page.get_text("words"))
    return words < 400 and len(page.get_drawings()) > 1000


def clean(text):
    """Common OCR slips in drawing notes: curly quotes and primes, 0.C. for
    O.C., a degree sign read for an inch mark."""
    text = text.upper()
    for wrong, right in (("”", '"'), ("“", '"'), ("″", '"'), ("’", "'"), ("‘", "'"),
                         ("′", "'"), ("°", '"'), ("×", "X"), ("，", ","), ("：", ":")):
        text = text.replace(wrong, right)
    text = re.sub(r"\b0\.\s?C\b", "O.C", text)
    return " ".join(text.split())


def scan_lines(page):
    """[(text, rect)] of a sheet rebuilt from a scan: the OCR lines scans.py
    wrote back as text, one line each, top to bottom."""
    lines = []
    for block in page.get_text("dict", flags=TEXT_ONLY)["blocks"]:
        for line in block.get("lines", []):
            text = " ".join(span["text"] for span in line["spans"]).strip()
            if text:
                rect = pymupdf.Rect(line["bbox"]) * page.rotation_matrix
                lines.append((clean(text), rect))
    return sorted(lines, key=lambda line: (line[1].y0, line[1].x0))


@cache
def page_lines(pdf_path, index):
    """[(text, rect in points as displayed)] read off one sheet by OCR,
    top to bottom. [] when OCR isn't installed or the sheet has real text."""
    page = pymupdf.open(pdf_path)[index]
    if from_scan(page):
        return scan_lines(page)
    if not available():
        return []
    if not drawn_text(page):
        return []
    pix = page.get_pixmap(dpi=DPI, colorspace=pymupdf.csGRAY)
    image = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.h, pix.w)
    k = 72 / DPI
    lines = []
    # The OCR model shrinks big images, which loses small notes, so the
    # sheet is read in overlapping tiles; a note cut by one tile's edge is
    # whole in the next, and repeats are dropped.
    height, width = image.shape
    step = TILE_PX - OVERLAP_PX
    for top in range(0, max(height - OVERLAP_PX, 1), step):
        for left in range(0, max(width - OVERLAP_PX, 1), step):
            tile = image[top:top + TILE_PX, left:left + TILE_PX]
            if tile.min() > 200:
                continue  # blank paper
            found, _ = _engine()(np.stack([tile] * 3, axis=-1))
            for box, text, confidence in found or []:
                if float(confidence) < MIN_CONFIDENCE:
                    continue
                xs = [(left + p[0]) * k for p in box]
                ys = [(top + p[1]) * k for p in box]
                rect = pymupdf.Rect(min(xs), min(ys), max(xs), max(ys))
                text = clean(text)
                same = [i for i, (t, r) in enumerate(lines)
                        if r.intersects(rect) and (r & rect).get_area() > 0.5 * min(r.get_area(), rect.get_area())]
                if same:
                    i = same[0]
                    if len(text) > len(lines[i][0]):  # keep the uncut reading
                        lines[i] = (text, rect)
                    continue
                lines.append((text, rect))
    return sorted(lines, key=lambda line: (line[1].y0, line[1].x0))


def page_text(pdf_path, index):
    """The sheet's text: the PDF's own text, plus what OCR reads off drawn
    notes (in reading order, one line per note line)."""
    page = pymupdf.open(pdf_path)[index]
    text = page.get_text()
    drawn = page_lines(pdf_path, index)
    if drawn:
        text += "\n" + "\n".join(t for t, _ in drawn)
    return text
