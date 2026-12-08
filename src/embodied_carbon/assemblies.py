"""Read the assemblies schedule (sheet A003) into layer recipes.

Each assembly row on A003 has a type tag (W1, R2, F1...), a bold title,
and a list of layers: thickness on the left, material on the right.
"""

import re
import sys

import pymupdf

from embodied_carbon.fonts import TEXT_ONLY
from embodied_carbon.intake import index_sheets

TAG = re.compile(r"^[NWPRF]\d+[a-z]?$")
HEADERS = {"TYPE", "DIAGRAM", "DESCRIPTION", "PERFORMANCE"}


def find_assemblies_sheet(pdf_path):
    """Return the 0-based page index of the ASSEMBLIES SCHEDULE sheet."""
    for sheet in index_sheets(pdf_path):
        if sheet["title"] == "ASSEMBLIES SCHEDULE":
            return sheet["page"] - 1
    raise ValueError("no ASSEMBLIES SCHEDULE sheet found")


def page_spans(page):
    """Every text span on the page as (rect, text, is_bold).

    Some text is drawn twice on top of itself, so duplicates are dropped.
    """
    spans = []
    seen = set()
    turn = page.rotation_matrix  # boxes as seen on the sheet, for rotated sheets
    for block in page.get_text("dict", flags=TEXT_ONLY)["blocks"]:
        for line in block.get("lines", []):
            for span in line["spans"]:
                text = span["text"].strip()
                key = (tuple(round(v) for v in span["bbox"]), text)
                if text and key not in seen:
                    seen.add(key)
                    bold = "Bold" in span["font"]
                    spans.append((pymupdf.Rect(span["bbox"]) * turn, text, bold))
    return spans


def thickness_mm(text):
    """'19mm (3/4")' -> 19.0, '5/8" (16mm)' -> 16.0, 'VAR' -> None."""
    match = re.search(r"(\d+(?:\.\d+)?)\s*mm", text)
    return float(match.group(1)) if match else None


def same_line(a, b):
    return abs((a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2) < 3


def parse_assemblies(pdf_path):
    """Return {tag: {"title": ..., "layers": [{"thickness_mm", "material"}]}}."""
    doc = pymupdf.open(pdf_path)
    page = doc[find_assemblies_sheet(pdf_path)]
    spans = page_spans(page)

    # Bold spans are assembly titles, section headers or note headings.
    # All of them end the assembly above them in the same column.
    bold = [s for s in spans if s[2] and s[1] not in HEADERS and not TAG.match(s[1])]
    tags = [s for s in spans if TAG.match(s[1])]

    assemblies = {}
    for rect, title, _ in bold:
        if "ASSEMBLIES" in title or "NOTES" in title or "LEGEND" in title:
            continue  # section header, not an assembly
        # The next bold span below this one in the same table column
        # (section headers start further left, so allow 450 pt that way).
        below = [
            b[0].y0
            for b in bold
            if b[0].y0 > rect.y1 and rect.x0 - 450 < b[0].x0 < rect.x0 + 300
        ]
        bottom = min(below, default=page.rect.height)

        in_row = [s for s in spans if rect.y1 < s[0].y0 < bottom and not s[2]]
        thicknesses = [s for s in in_row if rect.x0 - 60 < s[0].x0 < rect.x0]
        materials = [s for s in in_row if rect.x0 + 20 < s[0].x0 < rect.x0 + 250]
        materials.sort(key=lambda s: s[0].y0)

        layers = []
        for m_rect, material, _ in materials:
            thick = [t for t in thicknesses if same_line(t[0], m_rect)]
            if thick and not material.startswith("("):
                layers.append(
                    {"thickness_mm": thickness_mm(thick[0][1]), "material": material}
                )
            elif layers:
                layers[-1]["material"] += " " + material  # wrapped line

        # The type tag sits in the TYPE column of the same row.
        row_tags = [
            t
            for t in tags
            if t[0].x0 < rect.x0 - 300
            and rect.x0 - t[0].x0 < 500
            and rect.y0 - 10 < t[0].y0 < bottom
        ]
        if not row_tags or not layers:
            continue
        # PERFORMANCE column of the row: ratings and requirements such as
        # "RIGID INSULATION TO BE NON COMBUSTIBLE"
        notes = sorted(
            (s for s in in_row if rect.x0 + 250 <= s[0].x0 < rect.x0 + 520),
            key=lambda s: (round(s[0].y0), s[0].x0),
        )
        assemblies[row_tags[0][1]] = {
            "title": title,
            "layers": layers,
            "notes": " ".join(s[1] for s in notes),
            "page": page.number + 1,
        }

    doc.close()
    return assemblies


def read_assemblies(pdf_path):
    """The assembly schedule (A003) when the set has one; otherwise the
    build-ups written as notes on the sections and plans (read by OCR when
    they are drawn as lines)."""
    try:
        return parse_assemblies(pdf_path)
    except ValueError as schedule_missing:
        from embodied_carbon.callouts import callout_assemblies

        try:
            return callout_assemblies(pdf_path)
        except ValueError as notes_missing:
            raise ValueError(f"{schedule_missing}; {notes_missing}") from None


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.assemblies <drawings.pdf>")

    for tag, assembly in sorted(parse_assemblies(sys.argv[1]).items()):
        print(f"{tag}  {assembly['title']}")
        for layer in assembly["layers"]:
            thick = layer["thickness_mm"]
            thick = f"{thick:g} mm" if thick is not None else "var"
            print(f"      {thick:>8}  {layer['material']}")
