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


def read_all(pdf_path):
    """Everything above in one dict (used by the envelope takeoff)."""
    return {
        "finishes": finishes(pdf_path),
        "batt": batt_type(pdf_path),
        "window_frame": window_frame(pdf_path),
        "exterior_door": exterior_door(pdf_path),
        "zgirt": rail_thickness(pdf_path, "zgirt"),
        "channel": rail_thickness(pdf_path, "channel"),
    }
