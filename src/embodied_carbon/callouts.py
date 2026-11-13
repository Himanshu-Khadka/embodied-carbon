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

from embodied_carbon import ocr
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
    m = re.search(r"@\s*(\d{2})\s*\"?\s*O\.?C", text)
    return round(int(m.group(1)) * INCH, -1) if m else None


def layer(text, kind):
    """{"thickness_mm", "material"} for one note line, or None for a layer
    we leave out (membranes, papers: under 1% of the total)."""
    if re.search(r"BARRIER|PAPER|MEMBRANE|POLY\b|WRAP", text) and "INSUL" not in text:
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
        return {"thickness_mm": inches(text) or 12.7, "material": "GYPSUM BOARD"}
    if "BATT" in text or "LOOSE" in text or "BLOWN" in text:
        r = re.search(r"R-?\s*(\d{2})", text)
        what = "GLASS FIBRE LOOSE FILL" if "LOOSE" in text or "BLOWN" in text else "GLASS FIBRE BATT"
        return {"thickness_mm": None, "material": what + (f" R{r.group(1)}" if r else ""),
                "fill": True}
    if "RIGID" in text or "XPS" in text or "EPS" in text:
        r = re.search(r"R-?\s*(\d{1,2})", text)
        thick = inches(text) or (int(r.group(1)) / R_PER_INCH * INCH if r else None)
        return {"thickness_mm": thick, "material": "RIGID INSULATION"}
    if "SHEATHING" in text or "PLYWOOD" in text or "OSB" in text or "DECKING" in text:
        named = "PLYWOOD" in text or "OSB" in text
        return {"thickness_mm": inches(text) or 12.7,
                "material": "PLYWOOD SHEATHING" + ("" if named else " (type not named)")}
    if "SHINGLE" in text:
        return {"thickness_mm": 6, "material": "TYPICAL ASPHALT SHINGLES"}
    if "SIDING" in text or "CLADDING" in text:
        if "VINYL" in text:
            return {"thickness_mm": 6, "material": "TYPICAL VINYL SIDING"}
        if "METAL" in text or "STEEL" in text or "ALUMIN" in text:
            # "METAL SIDING OR FAUX STONE/BRICK": the first option is counted
            return {"thickness_mm": 1, "material": "METAL SIDING"}
        return {"thickness_mm": 8, "material": "CLADDING PLACE HOLDER"}
    if "METAL ROOF" in text or "STEEL ROOF" in text:
        return {"thickness_mm": 1, "material": "ROOFING PLACEHOLDER"}
    return {"thickness_mm": None, "material": text, "unknown": True}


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
    if not ocr.available():
        raise ValueError("OCR not installed: drawn notes can't be read")
    sheets = index_sheets(pdf_path)
    order = sorted(
        sheets,
        key=lambda s: (0 if "SECTION" in s["title"] else 1 if "PLAN" in s["title"] else 2),
    )
    found = {}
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
