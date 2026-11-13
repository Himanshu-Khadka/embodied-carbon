"""Download the public (non-CMHC) drawing sets used to test the takeoff on
drawings it was not built for. They go in data/raw/public/ (git-ignored).

    uv run python scripts/get_public_sets.py

Sources (free, published by the cities for permit use):
- City of Toronto, pre-approved garden and laneway suite plans (2025):
  https://www.toronto.ca/services-payments/building-construction/building-permit/before-you-apply-for-a-building-permit/pre-approved-building-plans/pre-approved-garden-and-laneway-suite-building-plans/
- City of Portland (designed by City of Eugene), pre-approved ADU plans (2024):
  https://www.portland.gov/ppd/residential-permitting/news/2024/4/29/new-pre-approved-adu-plans-now-available

Used for testing only. Check each city's terms before showing them in a demo.
"""

import sys
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "data/raw/public"
TORONTO = "https://www.toronto.ca/wp-content/uploads/2025/07/{}.pdf"
PORTLAND = "https://www.portland.gov/ppd/residential-permitting/documents/{}/download"

SETS = {
    # Toronto: GS = studio garden suite, G2 = two-bedroom garden suite,
    # LS = studio laneway suite, L2 = two-bedroom laneway suite; H = heat
    # pump, F = forced air; -0 = no fire-access option.
    "toronto/9659-GSH-0.pdf": TORONTO.format("9659-GSH-0"),
    "toronto/9616-GSF-0.pdf": TORONTO.format("9616-GSF-0"),
    "toronto/9671-G2H-0.pdf": TORONTO.format("9671-G2H-0"),
    "toronto/9602-LSH-0.pdf": TORONTO.format("9602-LSH-0"),
    "toronto/95ac-L2H-0.pdf": TORONTO.format("95ac-L2H-0"),
    "portland/adu-gable-roof-slab-grade-foundation.pdf": PORTLAND.format(
        "adu-gable-roof-slab-grade-foundation"
    ),
    "portland/adu-shed-roof-slab-grade-foundation.pdf": PORTLAND.format(
        "adu-shed-roof-slab-grade-foundation"
    ),
    "portland/adu-gable-roof-post-and-beam-foundation.pdf": PORTLAND.format(
        "adu-gable-roof-post-and-beam-foundation"
    ),
    "portland/adu-shed-roof-post-and-beam-foundation.pdf": PORTLAND.format(
        "adu-shed-roof-post-and-beam-foundation"
    ),
}


def main():
    for name, url in SETS.items():
        path = OUT / name
        if path.exists():
            print(f"have  {name}")
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=60) as response:
            data = response.read()
        if not data.startswith(b"%PDF"):
            sys.exit(f"not a PDF: {url}")
        path.write_bytes(data)
        print(f"got   {name} ({len(data) // 1024} KB)")


if __name__ == "__main__":
    main()
