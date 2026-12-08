"""Product names and supplier sizes written in the drawing notes.

The assembly table often leaves a product open ("CLADDING PLACE HOLDER",
"STUD CAVITY IN-FILL INSULATION") and the structural notes leave pile
length and helix to the pile supplier. Many plan sets still write these
down somewhere else: an elevation note, an insulation legend, a pile
schedule. This module looks for them and returns each value with the page
it was read from, so a row can cite it instead of being assumed.

Every reader returns None when the drawings don't say, and the caller
keeps its assumed value and says so.
"""

import re
from collections import Counter
from functools import cache

import numpy as np
import pymupdf

from embodied_carbon.intake import index_sheets

FT_TO_M = 0.3048
IN_TO_MM = 25.4


@cache
def page_texts(pdf_path):
    """[(page number, sheet_no, title, upper-case one-line text)]."""
    doc = pymupdf.open(pdf_path)
    sheets = {s["page"]: s for s in index_sheets(pdf_path)}
    out = []
    for number, page in enumerate(doc, start=1):
        s = sheets.get(number, {"sheet_no": "", "title": ""})
        out.append(
            (number, s["sheet_no"], s["title"], " ".join(page.get_text().upper().split()))
        )
    doc.close()
    return out


def _metres(value, unit):
    value = float(value)
    unit = unit.upper().replace(".", "")
    if unit == "MM":
        return value / 1000
    if unit in ("FT", "'"):
        return value * FT_TO_M
    return value


# Pile length or depth written as a number. A plan set that leaves it to
# the supplier ("MINIMUM DEPTH AS SHOWN IN THE SHOP DRAWINGS") has none.
_NUM = r"(\d+(?:\.\d+)?)\s*(MM|M|FT|')(?![A-Z])"
PILE_LENGTH = [
    # "PILE LENGTH: 7.5 M", "MIN. PILE LENGTH 6000MM", "PILE EMBEDMENT 6 M"
    r"PILE (?:SHAFT )?(?:LENGTH|DEPTH|EMBEDMENT)\s*(?:\((?:M|MM)\))?\s*[:=]?\s*(?:OF\s*)?(?:MIN(?:IMUM|\.)?\s*)?"
    + _NUM,
    # "PILES SHALL BE INSTALLED TO A MINIMUM DEPTH OF 6.0 M"
    r"PILES? SHALL (?:BE )?(?:INSTALLED |EMBEDDED |EXTEND )?(?:TO )?(?:A )?(?:MIN(?:IMUM|\.)?\s*)?"
    r"(?:LENGTH|DEPTH|EMBEDMENT)\s*(?:OF\s*)?" + _NUM,
    # "6.0 M LONG SCREW PILES", "7 M LG. HELICAL PILE"
    _NUM + r"\s*(?:LONG|LG\.?|DEEP)\s*(?:STEEL\s*)?(?:SCREW|HELICAL)\s*PILES?",
    # "SCREW PILE ... 219 DIA. x 7.5 M LONG"
    r"(?:SCREW|HELICAL) PILES?.{0,60}?X\s*" + _NUM + r"\s*(?:LONG|LG\b|LENGTH)",
]
HELIX = [
    # "356MM DIA. HELIX", "14" HELIX", "HELIX DIAMETER 356 MM"
    r"(\d{2,3})\s*(MM|\")\s*(?:DIA\.?|DIAMETER|Ø)?\s*(?:SINGLE\s*)?HELI(?:X|CES)\b",
    r"HELI(?:X|CES) (?:PLATE )?(?:DIA\.?|DIAMETER)\s*[:=]?\s*(?:OF\s*)?(\d{2,3})\s*(MM|\")",
]


def pile_specs(pdf_path):
    """{"length": (m, page) or None, "helix": (mm, page) or None}."""
    found = {"length": None, "helix": None}
    for page, _sheet_no, _, text in page_texts(pdf_path):
        if not ("PILE" in text or "HELI" in text):
            continue
        if found["length"] is None:
            for pattern in PILE_LENGTH:
                m = re.search(pattern, text)
                if m:
                    metres = _metres(*m.groups()[-2:])
                    if 2 <= metres <= 30:  # a pile, not a dowel or a cap
                        found["length"] = (metres, page)
                        break
        if found["helix"] is None:
            for pattern in HELIX:
                m = re.search(pattern, text)
                if m:
                    size, unit = m.groups()
                    mm = float(size) * (IN_TO_MM if unit == '"' else 1)
                    if 150 <= mm <= 1200:
                        found["helix"] = (mm, page)
                        break
    return found


# Named finishes that replace a placeholder layer. (keywords, factor key)
CLADDING = [
    (("VINYL SIDING", "VINYL CLADDING"), "vinyl_siding"),
    (("FIBRE CEMENT", "FIBER CEMENT", "HARDIE"), "fibre_cement_cladding"),
]
ROOFING = [
    (("ASPHALT SHINGLE", "ASPHALT ROOF SHINGLE", "ARCHITECTURAL SHINGLE"), "asphalt_shingles"),
    (("STANDING SEAM", "METAL ROOFING", "STEEL ROOFING", "PRE-FINISHED METAL ROOF"), "steel_roofing"),
]


def _most_named(pdf_path, choices, where):
    """The choice named most often on the sheets `where` picks, with the
    first page it is on. None when nothing is named, or two products tie
    (the drawings then don't say which one is the main finish)."""
    counts, first = Counter(), {}
    for page, sheet_no, title, text in page_texts(pdf_path):
        if not where(sheet_no, title):
            continue
        for keys, material in choices:
            n = sum(text.count(k) for k in keys)
            if n:
                counts[material] += n
                first.setdefault(material, page)
    ranked = counts.most_common(2)
    if not ranked or (len(ranked) == 2 and ranked[0][1] == ranked[1][1]):
        return None
    return ranked[0][0], first[ranked[0][0]]


def _architectural(sheet_no, title):
    return sheet_no.startswith("A") or not sheet_no


def finishes(pdf_path):
    """{"cladding": (factor key, page) or None, "roofing": ...} named on
    the architectural sheets (elevations, sections, finish notes)."""
    return {
        "cladding": _most_named(pdf_path, CLADDING, _architectural),
        "roofing": _most_named(pdf_path, ROOFING, _architectural),
    }


# Insulation legends list the hatches used on the sections, e.g.
# "RIGID INSULATION BELOW GRADE RIGID INSULATION MINERAL WOOL, BATT
# INSULATION LEGEND". One batt hatch means every batt drawn is that type.
BATTS = [
    (("MINERAL WOOL, BATT", "MINERAL WOOL BATT", "STONE WOOL BATT", "ROCK WOOL BATT", "ROCKWOOL BATT"), "mineral_wool_batt"),
    (("GLASS FIBRE BATT", "GLASS FIBER BATT", "FIBREGLASS BATT", "FIBERGLASS BATT"), "fibreglass_batt"),
]


def batt_type(pdf_path):
    """(factor key, page) of the only batt type in the insulation legend,
    preferring the assembly schedule sheet; None if there is no legend or
    it shows more than one batt type."""
    pages = page_texts(pdf_path)
    ordered = sorted(pages, key=lambda p: "ASSEMBL" not in p[2])
    for page, _, _, text in ordered:
        for m in re.finditer(r"INSULATION LEGEND", text):
            block = text[max(0, m.start() - 250) : m.start()]
            block = block.rsplit("LEGEND", 1)[-1]  # only this legend
            types = {mat for keys, mat in BATTS if any(k in block for k in keys)}
            if len(types) == 1:
                return types.pop(), page
    return None


def window_frame(pdf_path):
    """("pvc", page) when the drawings say the windows are vinyl / PVC."""
    pattern = r"\b(?:VINYL|PVC|UPVC)\b[^.]{0,25}\bWINDOWS?\b|\bWINDOWS?\b[^.]{0,25}\b(?:VINYL|PVC|UPVC)\b(?! SILL)"
    for page, sheet_no, _, text in page_texts(pdf_path):
        if _architectural(sheet_no, "") and re.search(pattern, text):
            return "pvc", page
    return None


def exterior_door(pdf_path):
    """("steel", page) when the drawings say the exterior doors are
    insulated steel / metal."""
    pattern = r"(?:INSULATED )?(?:STEEL|METAL) (?:EXTERIOR |ENTRY |INSULATED )?DOORS?\b|EXTERIOR[^.]{0,30}\b(?:STEEL|METAL)\b[^.]{0,10}DOOR"
    for page, sheet_no, _, text in page_texts(pdf_path):
        if _architectural(sheet_no, "") and re.search(pattern, text):
            return "steel", page
    return None


# Cold-formed steel thickness by gauge (mm), CFS design thickness
GAUGE_MM = {14: 1.73, 16: 1.37, 18: 1.09, 20: 0.84, 22: 0.68, 25: 0.45, 26: 0.45}
STEEL_KG_M3 = 7850


def rail_thickness(pdf_path, name):
    """(thickness mm, page) written next to a Z-GIRT or RESILIENT CHANNEL."""
    word = r"Z-?GIRTS?" if name == "zgirt" else r"(?:RESILIENT|FURRING) CHANNELS?"
    patterns = [
        r"(\d{2})\s*(?:GA\.?|GAUGE)\b[^.]{0,30}?" + word,
        word + r"[^.]{0,30}?(\d{2})\s*(?:GA\.?|GAUGE)\b",
        r"(\d\.\d+)\s*MM[^.]{0,20}?" + word,
        word + r"[^.]{0,20}?(\d\.\d+)\s*MM\b",
    ]
    for page, _, _, text in page_texts(pdf_path):
        for i, pattern in enumerate(patterns):
            m = re.search(pattern, text)
            if not m:
                continue
            if i < 2:
                mm = GAUGE_MM.get(int(m.group(1)))
            else:
                mm = float(m.group(1))
                mm = mm if 0.3 <= mm <= 3 else None
            if mm:
                return mm, page
    return None


def words_of(pdf_path: str, pattern: str) -> tuple[int, str] | None:
    """(page, exact words) of the first place the drawings match `pattern`."""
    for page, _, _, text in page_texts(pdf_path):
        m = re.search(pattern, text)
        if m:
            return page, m.group(0)
    return None


def strapping(pdf_path: str) -> tuple[int, int, int, str] | None:
    """(width mm, spacing mm, page, words) of the wood strapping / furring the
    carpentry spec calls for: "STRAPPING: ... USE 19 MM X 64 MM AT 406 MM O.C."."""
    pattern = r"STRAPPING:[^•]{0,120}?(USE (\d+) ?MM X (\d+) ?MM AT (\d+) ?MM O\.?C\.?)"
    for page, _, _, text in page_texts(pdf_path):
        m = re.search(pattern, text)
        if m:
            return int(m.group(3)), int(m.group(4)), page, m.group(1)
    return None


def rigid_board(pdf_path: str) -> tuple[int, str] | None:
    """(page, words) when an insulation legend names semi-rigid mineral wool:
    the one non-combustible board in the legend, so a build-up whose rigid
    insulation is "TO BE NON COMBUSTIBLE" can only be that."""
    for page, _, _, text in page_texts(pdf_path):
        m = re.search(r"MINERAL (?:WOOL|FIBRE), SEMI-RIGID", text)
        if m and "INSULATION LEGEND" in text:
            return page, m.group(0)
    return None


# Insulation legend names we hold a factor for.
LEGEND_BOARDS = {
    "EXTRUDED POLYSTYRENE": "xps_insulation",
    "EXPANDED POLYSTYRENE": "eps_insulation",
    "MINERAL WOOL, SEMI-RIGID": "mineral_wool_board",
}


def hatch_signature(page: pymupdf.Page, rect: pymupdf.Rect) -> np.ndarray | None:
    """Which way the lines of a hatch run: the drawn edge directions inside
    rect as a unit vector of 12 bins over 180 degrees (None if nothing is
    drawn there). A grid, a diagonal hatch and a batt each give their own."""
    pix = page.get_pixmap(matrix=pymupdf.Matrix(8, 8), clip=rect, colorspace=pymupdf.csGRAY)
    grey = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width).astype(float)
    down, across = np.gradient(grey)
    strength = np.hypot(across, down)
    edges = strength > 20
    bins, _ = np.histogram(
        np.degrees(np.arctan2(down, across))[edges] % 180, bins=12, range=(0, 180), weights=strength[edges]
    )
    size = np.linalg.norm(bins)
    return bins / size if size else None


def leader_end(segments: list, label: pymupdf.Rect) -> tuple[pymupdf.Point, pymupdf.Point] | None:
    """Where the leader that starts beside a label ends, and the point before
    it (its direction): the stub at the label followed through its bends."""
    best = None
    for a, b in segments:
        for start, tip in ((a, b), (b, a)):
            beside = 0 < label.x0 - start.x < 12 or 0 < start.x - label.x1 < 12
            if not (beside and label.y0 - 4 < start.y < label.y1 + 4):
                continue
            before = start
            for _ in range(4):
                onward = [
                    (c, d) for s in segments for c, d in ((s[0], s[1]), (s[1], s[0]))
                    if abs(c - tip) < 1 and abs(d - before) > 5 and abs(d - c) > 15
                ]
                if not onward:
                    break
                before, tip = tip, max(onward, key=lambda s: abs(s[1] - s[0]))[1]
            reach = abs(tip - start)
            if reach > 40 and (best is None or reach > best[0]):
                best = (reach, tip, before)
    return best and (best[1], best[2])


@cache
def below_grade_board(pdf_path: str) -> tuple[str, str, int, str] | None:
    """(factor key, legend name, page, label) of the rigid insulation drawn
    against the foundation: a detail label such as "RIGID INSULATION TO TOP
    OF FOOTING" points at a hatch, and the insulation legend on the same
    sheet names that hatch. None unless one legend entry clearly matches."""
    doc = pymupdf.open(pdf_path)
    try:
        for number, page in enumerate(doc, start=1):
            titles = page.search_for("INSULATION LEGEND")
            labels = [r for r in page.search_for("RIGID INSULATION") if titles and not titles[0].y1 < r.y0 < titles[0].y1 + 110]
            if not labels:
                continue
            title, blocks = titles[0], page.get_text("blocks")
            legend = {}
            for block in blocks:
                box, name = pymupdf.Rect(block[:4]), " ".join(block[4].split())
                if title.y1 < box.y0 < title.y1 + 110 and title.x0 - 10 < box.x0 < title.x0 + 120:
                    swatch = pymupdf.Rect(title.x0 + 4, box.y0 + 2, box.x0 - 12, box.y1 - 2)
                    if not swatch.is_empty:
                        legend[name] = hatch_signature(page, swatch)
            segments = [(i[1], i[2]) for d in page.get_drawings() for i in d["items"] if i[0] == "l"]
            for label in labels:
                words = next((" ".join(b[4].split()) for b in blocks if pymupdf.Rect(b[:4]).intersects(label)), "")
                end = leader_end(segments, label) if re.search(r"FOOTING|FOUNDATION|BELOW GRADE", words) else None
                if not end:
                    continue
                tip, before = end
                inside = tip + (tip - before) / abs(tip - before) * 6  # just past the arrow, in the hatch
                drawn = hatch_signature(page, pymupdf.Rect(inside.x - 7, inside.y - 4, inside.x + 7, inside.y + 4))
                scores = sorted(
                    ((float(drawn @ s), name) for name, s in legend.items() if s is not None and drawn is not None),
                    reverse=True,
                )
                clear = scores and scores[0][0] >= 0.9 and (len(scores) == 1 or scores[0][0] - scores[1][0] >= 0.1)
                if clear and scores[0][1] in LEGEND_BOARDS:
                    return LEGEND_BOARDS[scores[0][1]], scores[0][1], number, words
    finally:
        doc.close()
    return None


# Where the drawings themselves say a product is not chosen yet.
LEFT_OPEN = {
    "cladding": r"CLADDING PLACE ?HOLDER, TYPE \d|CLADDING TYPE: TBC",
    "pile": r"PILES SHALL BE INSTALLED TO MINIMUM DEPTH AS SHOWN IN THE SHOP DRAWINGS"
    r"|SCREW PILES? (?:SHALL|TO) BE DESIGNED (?:AND SUPPLIED )?BY THE PILING (?:CONTRACTOR|SUPPLIER)",
    "truss": r"(?:WOOD |ROOF )?TRUSSES SHALL BE DESIGNED AND (?:FABRICATED|SUPPLIED) BY THE TRUSS SUPPLIER",
    "joist": r"FOR JOIST SERIES AND LAYOUT, SEE SUPPLIER'S SHOP DRAWINGS",
}


def stated_area(pdf_path: str) -> dict | None:
    """Floor area the drawings state for the whole building: the TOTAL row
    of GROSS AREA in the code matrix. {"m2", "page", "words"} or None."""
    doc = pymupdf.open(pdf_path)
    found = None
    for number, page in enumerate(doc, start=1):
        turn = page.rotation_matrix
        words = [(pymupdf.Rect(w[:4]) * turn, w[4].upper()) for w in page.get_text("words")]
        for gross, _ in [w for w in words if w[1] == "GROSS"]:
            head = [r for r, t in words if t == "AREA" and abs(r.y0 - gross.y0) < 3 and 0 < r.x0 - gross.x1 < 15]
            # the row that starts "TOTAL (m2):" below the heading, and its number
            rows = [r for r, t in words if t == "TOTAL" and 5 < r.y0 - gross.y0 < 150 and r.x0 > gross.x1]
            for row in sorted(rows, key=lambda r: r.y0) if head else []:
                numbers = [
                    (r.x0, t) for r, t in words
                    if abs(r.y0 - row.y0) < 4 and r.x0 > row.x1 and re.fullmatch(r"[\d,]+(?:\.\d+)?", t)
                ]
                unit = next((t for r, t in words if abs(r.y0 - row.y0) < 4 and 0 < r.x0 - row.x1 < 20), "")
                if numbers and "M" in unit:
                    value = min(numbers)[1]
                    found = {
                        "m2": float(value.replace(",", "")),
                        "page": number,
                        "words": f"GROSS AREA (m2) TOTAL (m2): {value}",
                    }
                    break
        if found:
            break
    doc.close()
    return found


def dwellings(pdf_path: str, plan_pages: tuple[int, ...] = ()) -> dict | None:
    """Homes in the building: "NUMBER OF UNITS 4" where the drawings say it,
    else the highest "UNIT n" label on the floor plans (1-based pages).
    {"n", "page", "words"} or None."""
    stated = words_of(pdf_path, r"NUMBER OF (?:DWELLING )?UNITS:? (\d{1,3})\b")
    if stated:
        return {"n": int(stated[1].split()[-1]), "page": stated[0], "words": stated[1]}
    best = None
    for page, _, _, text in page_texts(pdf_path):
        labels = {int(n) for n in re.findall(r"\bUNIT (\d{1,2})\b(?![.,]\d)", text)} - {0}
        if page in plan_pages and labels and (best is None or max(labels) > best["n"]):
            best = {"n": max(labels), "page": page, "words": f"UNIT {max(labels)}"}
    return best


def read_all(pdf_path):
    """Everything above in one dict (used by the envelope takeoff)."""
    return {
        "finishes": finishes(pdf_path),
        "batt": batt_type(pdf_path),
        "window_frame": window_frame(pdf_path),
        "exterior_door": exterior_door(pdf_path),
        "door_core": words_of(pdf_path, r"EXTERIOR DOORS? TO HAVE INSULATED CORE"),
        "zgirt": rail_thickness(pdf_path, "zgirt"),
        "channel": rail_thickness(pdf_path, "channel"),
        "strapping": strapping(pdf_path),
        "rigid_board": rigid_board(pdf_path),
        "below_grade": below_grade_board(pdf_path),
        "left_open": {k: words_of(pdf_path, p) for k, p in LEFT_OPEN.items()},
    }
