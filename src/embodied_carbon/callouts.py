"""Build-ups read from the notes on sections and plans, for sets with no
assembly schedule (sheet A003 in CMHC sets).

Small-building sets write each build-up as a note on the section:

    EXTERIOR WALL, TYP.
    -5/8" TYPE 'X' GYPSUM BOARD
    -VAPOUR BARRIER
    -2"x6" @ 16" O.C.
    -R22 BATT INSULATION
    -1/2" EXTERIOR SHEATHING
    -METAL SIDING OR FAUX STONE/BRICK EXTERIOR CLADDING

Each layer is turned into the wording our material rules know (see
envelope.RULES), with its thickness in mm. What the note leaves open
(sheathing type, which cladding) is picked and said in the layer name.
The slab and foundation insulation come from the notes around the footing.
"""

import re
import sys

import pymupdf

from embodied_carbon import ocr
from embodied_carbon.fonts import TEXT_ONLY
from embodied_carbon.intake import index_sheets

INCH = 25.4
LUMBER = {2: 38, 3: 64, 4: 89, 6: 140, 8: 184, 10: 235, 12: 286}
# Board insulation thickness from its R-value (imperial, ~R5 per inch: XPS)
R_PER_INCH = 5.0

HEADING = re.compile(
    r"^(EXTERIOR WALL|ROOF|CEILING|INTERIOR WALL|PARTITION WALL)S?\b[ ,.]*(TYP\.?|TYPICAL)?\.?$"
)
RUNS_ON = re.compile(r"(\bOR|\bAND|FAUX|EXTERIOR|INTERIOR|C/W|WITH|[,/&])$")
TAGS = {"EXTERIOR WALL": "W1", "ROOF": "R1", "CEILING": "R1",
        "INTERIOR WALL": "P", "PARTITION WALL": "P"}


def inches(text):
    """'5/8"' -> 15.9, '1/2"' -> 12.7, '3"' -> 76.2, '1-1/2"' -> 38.1 (mm)."""
    m = re.search(r"(?:(\d+)[- ])?(\d+)/(\d+)\s*\"", text)
    if m:
        whole = int(m.group(1) or 0)
        return (whole + int(m.group(2)) / int(m.group(3))) * INCH
    m = re.search(r"(\d+(?:\.\d+)?)\s*\"", text)
    return float(m.group(1)) * INCH if m else None


def spacing_mm(text):
    m = re.search(r"@\s*(\d{2})\s*\"?\s*O\.?C", text) or re.search(
        r"(\d{2})\s*\"\s*(?:O\.?C|ON CENTER)", text)
    return round(int(m.group(1)) * INCH, -1) if m else None


def layer(text, kind):
    """{"thickness_mm", "material"} for one note line, or None for a layer
    we leave out (membranes, papers: under 1% of the total)."""
    if re.search(r"BARRIER|PAPER|MEMBRANE|POLY\b|WRAP", text) and not re.search(
            r"INSUL|SIDING|CLADDING|SHINGLE", text):
        return None
    lumber = re.search(r"2\"?\s*X\s*(\d{1,2})\"?", text)
    if lumber and int(lumber.group(1)) in LUMBER:
        depth = LUMBER[int(lumber.group(1))]
        at = spacing_mm(text)
        at_text = f" @ {at:.0f}MM" if at else ""
        if int(lumber.group(1)) <= 3 or "PURLIN" in text or "STRAP" in text:
            return {"thickness_mm": 38, "material": f"WOOD STRAPPING 38x{depth}{at_text}"}
        if "JOIST" in text or "RAFTER" in text:
            return {"thickness_mm": depth, "material": f"ROOF FRAMING 38x{depth}{at_text}"}
        if "TRUSS" in text:
            return {"thickness_mm": 89, "material": f"PRE FABRICATED ROOF TRUSS{at_text}"}
        return {"thickness_mm": depth, "material": f"WOOD STUD FRAMING 38x{depth}{at_text}"}
    if "TRUSS" in text:
        return {"thickness_mm": 89, "material": "PRE FABRICATED ROOF TRUSS"}
    if "GYPSUM" in text or "DRYWALL" in text:
        return {"thickness_mm": board(text), "material": "GYPSUM BOARD"}
    if "BATT" in text or "LOOSE" in text or "BLOWN" in text:
        r = re.search(r"R-?\s*(\d{2})", text)
        what = "GLASS FIBRE LOOSE FILL" if "LOOSE" in text or "BLOWN" in text else "GLASS FIBRE BATT"
        return {"thickness_mm": None, "material": what + (f" R{r.group(1)}" if r else ""),
                "fill": True}
    if re.search(r"\bR-?\s*\d{2}\b", text) and "INSUL" in text and "RIGID" not in text:
        r = re.search(r"R-?\s*(\d{2})", text).group(1)
        what = "GLASS FIBRE BATT" if kind in ("EXTERIOR WALL", "INTERIOR WALL",
                                              "PARTITION WALL") else "GLASS FIBRE LOOSE FILL"
        return {"thickness_mm": None, "material": f"{what} R{r}", "fill": True}
    if "RIGID" in text or "XPS" in text or "EPS" in text:
        r = re.search(r"R-?\s*(\d{1,2})", text)
        thick = inches(text) or (int(r.group(1)) / R_PER_INCH * INCH if r else None)
        return {"thickness_mm": thick, "material": "RIGID INSULATION"}
    if any(w in text for w in ("SHEATHING", "PLYWOOD", "OSB", "DECKING", "CDX")):
        named = "PLYWOOD" in text or "OSB" in text or "CDX" in text
        return {"thickness_mm": board(text),
                "material": "PLYWOOD SHEATHING" + ("" if named else " (type not named)")}
    if "SHINGLE" in text:
        return {"thickness_mm": 6, "material": "TYPICAL ASPHALT SHINGLES"}
    if "SIDING" in text or "CLADDING" in text:
        if "VINYL" in text and "OR" not in text.split():
            return {"thickness_mm": 6, "material": "TYPICAL VINYL SIDING"}
        if "METAL" in text or "STEEL" in text or "ALUMIN" in text:
            # "METAL SIDING OR FAUX STONE/BRICK": the first option is counted
            return {"thickness_mm": 1, "material": "METAL SIDING"}
        if "LAP" in text:  # wood, fibre cement or vinyl: not said
            return {"thickness_mm": 8, "material": "LAP SIDING"}
        return {"thickness_mm": 8, "material": "CLADDING PLACE HOLDER"}
    if "METAL ROOF" in text or "STEEL ROOF" in text:
        return {"thickness_mm": 1, "material": "ROOFING PLACEHOLDER"}
    return {"thickness_mm": None, "material": text, "unknown": True}


def board(text):
    """Board thickness (mm): the first size if it is a board size (<= 1"),
    else 1/2". A stacked fraction read apart gives 2" or 16"."""
    mm = inches(text)
    return mm if mm and mm <= INCH else 12.7


def build_ups(lines, page):
    """{tag: assembly} from the headed notes on one sheet."""
    found = {}
    for i, (text, rect) in enumerate(lines):
        m = HEADING.match(text.lstrip("- "))
        if not m:
            continue
        kind = m.group(1)
        # The layers follow line after line in the same column; a blank
        # line's worth of gap ends the note. OCR often drops the leading
        # dash, so a line is a new layer unless the last one runs on.
        items, bottom, height = [], rect.y1, rect.height
        for other, r in lines[i + 1:]:
            if abs(r.x0 - rect.x0) > 3 * height:
                continue  # another column
            if r.y0 - bottom > 0.5 * height:
                break
            other = other.lstrip("- ")
            if items and (RUNS_ON.search(items[-1]) or other.startswith("(")):
                items[-1] += " " + other
            else:
                items.append(other)
            bottom = r.y1
        layers = [x for x in (layer(t, kind) for t in items) if x]
        skipped = [x["material"] for x in layers if x.get("unknown")]
        layers = [x for x in layers if not x.get("unknown")]
        if len(layers) < 2:
            continue
        framing = next((x["thickness_mm"] for x in layers
                        if "FRAMING" in x["material"]), None)
        for x in layers:  # insulation fills the framing cavity
            if x.pop("fill", False):
                x["thickness_mm"] = framing or (350 if "LOOSE" in x["material"] else 140)
                x["material"] += " IN CAVITY" if "BATT" in x["material"] else ""
        tag = TAGS[kind]
        if len(layers) > len(found.get(tag, {}).get("layers", [])):
            found[tag] = {
                "title": f"{text.lstrip('- ')} (read from drawn notes, page {page})",
                "layers": layers,
                "ocr_page": page,
                "notes": items,
                "skipped": skipped,
            }
    return found


PARAGRAPH = re.compile(
    r"^(?:TYPICAL )?(EXTERIOR WALL|WALL|ROOF/CEILING|ROOF|CEILING|FLOOR) CONSTRUCTION:?$")
PARAGRAPH_KIND = {"WALL": "EXTERIOR WALL", "ROOF/CEILING": "ROOF"}
# Where a new layer starts inside a run-on note.
STARTS = re.compile(
    r"(?:(?<![\d/])\d+(?:/\d+)?\"\s*(?:CDX|GYPSUM|OSB|PLYWOOD|DRYWALL)"
    r"|\b2\s*X\s*\d+\s*(?:#\d\s*)?(?:STUDS?|RAFTERS?|JOISTS?)"
    r"|\bR-?\s?\d{2}\b|\bENGINEERED TRUSS|\bPRE-?FAB\w* TRUSS"
    r"|\b(?:LAP|VINYL|FIBRE CEMENT|FIBER CEMENT|CEDAR) SIDING"
    r"|\b(?:ASPHALT|COMPOSITION) SHINGLE)"
)


def paragraph_build_ups(lines, page):
    """Build-ups written as one run-on note under a heading, as in US sets:

        TYPICAL WALL CONSTRUCTION:
        LAP SIDING OVER WATER RESISTIVE BARRIER 1/2" CDX OR 7/16" OSB
        SHEATHING 2 X 6 #2 STUDS 16" ON CENTER ... R-21 INSULATION
        1/2" GYPSUM BOARD

    The note is cut where a layer starts (a board size, a stud size, an
    R-value, a siding or shingle name)."""
    found = {}
    for i, (text, rect) in enumerate(lines):
        m = PARAGRAPH.match(text.strip())
        if not m:
            continue
        kind = PARAGRAPH_KIND.get(m.group(1), m.group(1))
        if kind not in TAGS:
            continue
        body, bottom, height = [], rect.y1, rect.height
        for other, r in lines[i + 1:]:
            if r.y0 - bottom > 1.5 * height:
                break
            if r.x0 < rect.x0 - 3 * height or r.x0 > rect.x1:
                continue  # another column
            body.append(other)
            bottom = max(bottom, r.y1)
        # "SHEATHING2 X 6", "INSULATION1/2"": words run together in the PDF
        note = re.sub(r"([A-Z])(\d)", r"\1 \2", " ".join(body)).replace("R- ", "R-")
        cuts = [x.start() for x in STARTS.finditer(note)]
        pieces = [note[a:b].strip() for a, b in zip([0] + cuts, cuts + [len(note)])]
        items = []
        for piece in filter(None, pieces):
            if items and RUNS_ON.search(items[-1]):
                items[-1] += " " + piece
            else:
                items.append(piece)
        items = [x for x in items if "HEADER" not in x or "STUD" in x]
        layers = []
        for x in (layer(t, kind) for t in items):
            # a stacked fraction read apart repeats a board: keep the first
            if x and not x.get("unknown") and x["material"] not in [y["material"] for y in layers]:
                layers.append(x)
        if len(layers) < 2:
            continue
        framing = next((x["thickness_mm"] for x in layers if "FRAMING" in x["material"]), None)
        for x in layers:
            if x.pop("fill", False):
                x["thickness_mm"] = framing or (350 if "LOOSE" in x["material"] else 140)
                x["material"] += " IN CAVITY" if "BATT" in x["material"] else ""
        found[TAGS[kind]] = {
            "title": f"{text.strip().rstrip(':')} (read from notes, page {page})",
            "layers": layers,
            "notes": items,
        }
    return found


def text_lines(pdf_path, index):
    """[(text, rect)] of the sheet's own text as displayed (rotated sheets
    turned upright), one entry per row of words, top to bottom."""
    page = pymupdf.open(pdf_path)[index]
    spans = []
    for block in page.get_text("dict", flags=TEXT_ONLY)["blocks"]:
        for line in block.get("lines", []):
            text = "".join(s["text"] for s in line["spans"]).strip()
            if text:
                spans.append((text, pymupdf.Rect(line["bbox"]) * page.rotation_matrix))
    spans.sort(key=lambda t: (round(t[1].y0), t[1].x0))
    rows = []
    for text, rect in spans:  # same baseline and touching: one row
        if rows and abs(rows[-1][1].y0 - rect.y0) < 3 and rect.x0 - rows[-1][1].x1 < 20:
            rows[-1] = (rows[-1][0] + " " + text, rows[-1][1] | rect)
        else:
            rows.append((text, rect))
    return [(" ".join(t.upper().split()), r) for t, r in rows]


def slab_and_foundation(lines, page):
    """F1 (under-slab insulation and gravel) and N1 (foundation wall
    insulation) from the notes round the footing on a section."""
    text = " | ".join(t for t, _ in lines)
    found = {}
    slab = []
    m = re.search(r"R-?\s*(\d{1,2})\s*RIGID ?INSULATION ?/? ?VAPOU?R ?BARRIER", text)
    under = re.search(r"(?:CONCRETE (?:BASE|SLAB)|SLAB ON GRADE)[^|]*\|[^|]*R-?\s*(\d{1,2})\s*RIGID", text)
    r_slab = under or m
    if r_slab:
        slab.append({"thickness_mm": int(r_slab.group(1)) / R_PER_INCH * INCH,
                     "material": "RIGID INSULATION UNDER SLAB"})
    gravel = re.search(r"(\d{1,2})\"\s*(?:CLEAR |CRUSHED )?(?:GRAVEL|STONE|GRANULAR)", text)
    if gravel:
        slab.append({"thickness_mm": int(gravel.group(1)) * INCH, "material": "GRANULAR BASE"})
    if slab:
        found["F1"] = {"title": f"SLAB ON GRADE (read from drawn notes, page {page})",
                       "layers": slab, "ocr_page": page}
    wall = None
    for i, (t, rect) in enumerate(lines):
        m = re.search(r"CONTINUOUS\s*R-?\s*(\d{1,2})", t)
        if not m:
            continue
        # "CONTINUOUS R10 / RIGID INSULATION" over two lines (OCR may read
        # RIGID as RICID): look at the line below in the same column
        below = [x for x, r in lines[i + 1:i + 4] if abs(r.x0 - rect.x0) < 3 * rect.height]
        if "RI" in t[m.end():] and "INSUL" in t or (below and "INSUL" in below[0]):
            wall = m
            break
    if wall:
        found["N1"] = {
            "title": f"FOUNDATION INSULATION (read from drawn notes, page {page})",
            "layers": [{"thickness_mm": int(wall.group(1)) / R_PER_INCH * INCH,
                        "material": "RIGID INSULATION (FOUNDATION)"}],
            "ocr_page": page,
        }
    return found


def callout_assemblies(pdf_path):
    """{tag: assembly} read from the drawn notes on section sheets (then
    plan sheets). Raises ValueError when there are none to read."""
    found = {}
    doc = pymupdf.open(pdf_path)
    for index, page in enumerate(doc):  # notes written as text: cheap, every sheet
        if "CONSTRUCTION" not in page.get_text().upper():
            continue
        for tag, assembly in paragraph_build_ups(text_lines(pdf_path, index), index + 1).items():
            if len(assembly["layers"]) > len(found.get(tag, {}).get("layers", [])):
                found[tag] = assembly
    if {"W1", "R1"} <= found.keys():
        return found
    if not ocr.available():
        if found:
            return found
        raise ValueError("OCR not installed: drawn notes can't be read")
    sheets = index_sheets(pdf_path)
    order = sorted(
        sheets,
        key=lambda s: (0 if "SECTION" in s["title"] else 1 if "PLAN" in s["title"] else 2),
    )
    for sheet in order:
        if not any(w in sheet["title"] for w in ("SECTION", "PLAN", "DETAIL")):
            continue
        lines = ocr.page_lines(pdf_path, sheet["page"] - 1)
        if not lines:
            continue
        for tag, assembly in {**slab_and_foundation(lines, sheet["page"]),
                              **build_ups(lines, sheet["page"])}.items():
            if len(assembly["layers"]) > len(found.get(tag, {}).get("layers", [])):
                found[tag] = assembly
        if {"W1", "R1"} <= found.keys():
            break
    if not found:
        raise ValueError("no build-up notes found on the sections or plans")
    return found


if __name__ == "__main__":
    for tag, a in sorted(callout_assemblies(sys.argv[1]).items()):
        print(tag, a["title"])
        for x in a["layers"]:
            t = x["thickness_mm"]
            print(f"   {t:7.1f} mm  {x['material']}" if t else f"       var  {x['material']}")
