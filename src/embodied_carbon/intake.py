# TODO (review 2026-10-21, tested on all 7 CMHC drawing sets):
# 1. Rotated pages (page.rotation == 90) return nothing: fourplex M&E sheets
#    (pp. 31-37) and the last 4 pages of ADU 02. Convert word coords with
#    pymupdf.Rect(w[:4]) * page.rotation_matrix before the bottom-right filter.
# 2. Rowhouse 01 S201 gives scale 'SHEET NO: S201': "As indicated" sits ~4 pt
#    ABOVE its SCALE: label, so y-sorting breaks reading order. Find each label
#    word and take the words to its right on the same line (y within +-10 pt).
# 3. Titles pick up extra text ("... AB Fourplex 01 PROJECT NO: 241058", and on
#    A003 "PER ASSEMBLIES SCHEDULE TO BE 9.36"). Add PROJECT NO as a stop label;
#    only take title words below SHEET TITLE: and above the project name.
# 4. Sheet no 'A101a AS' (fourplexes p.12): stray drawing word; fixed by #2.
# 5. __main__ hard-codes the Fourplex path; use sys.argv[1].
# Done when: every page except the cover has sheet_no, title and scale on all
# 7 *_Drawings*.pdf files (not *Drawings*, which also matches "List of Drawings").

import pymupdf
import re

def index_sheets(pdf_path):
    """Return the title-block metadata for each page in a PDF."""
    records = []
    doc = pymupdf.open(pdf_path)

    for page_number, page in enumerate(doc, start=1):
        words = [
            word
            for word in page.get_text("words")
            if word[0] > 0.85 * page.rect.width
            and word[1] > 0.75 * page.rect.height
        ]
        words.sort(key=lambda word: (round(word[1]), word[0]))
        title_block = " ".join(word[4] for word in words)

        def field_value(label):
            match = re.search(
                rf"{label}:\s*(.*?)(?=\s+(?:SHEET TITLE|SCALE|SHEET NO):|$)",
                title_block,
            )
            return match.group(1).strip() if match else ""

        records.append(
            {
                "page": page_number,
                "sheet_no": field_value("SHEET NO"),
                "title": field_value("SHEET TITLE"),
                "scale": field_value("SCALE"),
            }
        )

    doc.close()
    return records



if __name__ == "__main__":
    from pathlib import Path

    pdf_path = (
        Path(__file__).resolve().parents[2]
        / "data/raw/AB_Fourplex_01_Technical_Design_Package/AB_Fourplex_01_Drawings.pdf"
    )
    sheets = index_sheets(pdf_path)
    print(f"{'page':>4}  {'sheet_no':<12}  {'title':<40}  scale")
    for sheet in sheets:
        print(
            f"{sheet['page']:>4}  {sheet['sheet_no']:<12}  "
            f"{sheet['title']:<40}  {sheet['scale']}"
        )