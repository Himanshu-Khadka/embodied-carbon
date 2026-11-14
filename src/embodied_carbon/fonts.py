"""Repair PDFs whose text comes out as gibberish.

Some CAD exports embed Arial as a Type0 font with Identity-H encoding and no
ToUnicode map, so the text is stored as glyph numbers: "HOUSING" reads
"+286,1*". In the standard Arial glyph order the printable ASCII characters
are glyphs 3-97 (code - 29), so we add that map to each such font and read a
repaired copy instead. Sets without the problem are used as they are.
"""

import hashlib
from pathlib import Path

import pymupdf

CACHE_DIR = Path(__file__).resolve().parents[2] / "data/out/cache/fonts"
# get_text("dict") without the page's pictures: the takeoff reads only the
# text, and copying a full-sheet scan out on every read took seconds a page
TEXT_ONLY = pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES
TO_UNICODE = b"""/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Arial-GlyphOrder def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0003> <0061> <0020>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end"""


def shifted_fonts(doc):
    """Font xrefs whose text reads as glyph numbers (spaces come out as \\x03)."""
    found = set()
    for page in doc:
        fonts = {
            f[0]: f
            for f in page.get_fonts()
            if f[2] == "Type0"
            and f[5] == "Identity-H"
        }
        if not fonts:
            continue
        names = {f[3].split("+")[-1]: x for x, f in fonts.items()}
        for block in page.get_text("dict", flags=TEXT_ONLY)["blocks"]:
            for line in block.get("lines", []):
                for span in line["spans"]:
                    xref = names.get(span["font"])
                    if xref and "\x03" in span["text"]:
                        found.add(xref)
    return found


def readable(pdf_path):
    """Path of a copy with the glyph map added, or pdf_path if not needed."""
    doc = pymupdf.open(pdf_path)
    try:
        fonts = shifted_fonts(doc)
        if not fonts:
            return str(pdf_path)
        digest = hashlib.sha256(Path(pdf_path).read_bytes()).hexdigest()[:16]
        fixed = CACHE_DIR / f"{digest}_{Path(pdf_path).name}"
        if not fixed.exists():
            cmap = doc.get_new_xref()
            doc.update_object(cmap, "<<>>")
            doc.update_stream(cmap, TO_UNICODE)
            for xref in fonts:
                doc.xref_set_key(xref, "ToUnicode", f"{cmap} 0 R")
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            doc.save(fixed, garbage=1, deflate=True)
        return str(fixed)
    finally:
        doc.close()
