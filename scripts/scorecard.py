"""Accuracy scorecard: run the takeoff on every drawing set we have and
compare with the reference values in data/reference/scorecard.csv.

    uv run python scripts/scorecard.py            # all sets
    uv run python scripts/scorecard.py toronto    # sets whose path has "toronto"

Sets: the CMHC packages in data/raw (*_Drawings*.pdf, ON/*.pdf) and the
public sets in data/raw/public (get them with scripts/get_public_sets.py).
Rules engine only (no AI), no cache, so each run measures the code as it is.

Writes data/out/scorecard.md and prints the same table. A set that gives
0 kg, or a reference more than 25% off, is the work list.
"""

import csv
import re
import sys
import time
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")

from embodied_carbon.report import report  # noqa: E402 (after the warning filter)

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw"
REFS = ROOT / "data/reference/scorecard.csv"
OUT = ROOT / "data/out/scorecard.md"


def drawing_sets():
    found = [p for p in RAW.rglob("*_Drawings*.pdf") if "List" not in p.name]
    found += list((RAW / "ON").glob("*.pdf")) + list((RAW / "public").rglob("*.pdf"))
    return sorted(set(found))


def norm(text):
    return re.sub(r"[^A-Z0-9]", "", text.upper())


def references(path):
    """{metric: (value, source)} for a set. A key matches when it is part of
    the file name (ignoring case and separators); NRCan keys are Alberta
    designs, so Ontario files are skipped for them."""
    out = {}
    if not REFS.exists():
        return out
    name = norm(path.stem)
    with open(REFS, newline="") as f:
        for row in csv.DictReader(f):
            if norm(row["set"]) not in name:
                continue
            if "NRCAN" in norm(row["source"]) and "/ON/" in str(path):
                continue
            out[row["metric"]] = (float(row["value"]), row["source"])
    return out


def off(ours, theirs):
    return f"{100 * (ours - theirs) / theirs:+.0f}%" if theirs else ""


def main(filter_text=""):
    rows = []
    for path in drawing_sets():
        if filter_text.lower() not in str(path).lower():
            continue
        group = path.relative_to(RAW).parts[0]
        start = time.time()
        try:
            data = report(path, use_cache=False, engine="rules")
            error = ""
        except Exception as e:  # noqa: BLE001 -- the scorecard must finish; a crash is a finding
            data, error = None, f"{type(e).__name__}: {e}"[:80]
        seconds = time.time() - start
        refs = references(path)
        row = {"set": path.stem, "group": group, "secs": f"{seconds:.0f}"}
        if data is None:
            row |= {"total_t": "CRASH", "note": error}
            rows.append(row)
            continue
        total = data["total_kg"]
        area = data.get("floor_area_m2") or 0
        steps = sorted({g["step"] for g in data["gaps"]})
        row |= {
            "total_t": f"{total / 1000:.1f}",
            "area_m2": f"{area:.0f}",
            "kg_m2": f"{total / area:.0f}" if area else "",
            "assumed": f"{100 * (data.get('assumed_share') or 0):.0f}%",
            "gaps": ", ".join(steps),
        }
        if "floor_area_m2" in refs:
            row["area_vs_ref"] = off(area, refs["floor_area_m2"][0])
        if "total_kg" in refs:
            row["total_vs_ref"] = off(total, refs["total_kg"][0])
        rows.append(row)
        print(f"{path.stem}: {row.get('total_t')} t, {row.get('area_m2')} m2, gaps: {row.get('gaps')}", flush=True)

    columns = ["set", "group", "total_t", "area_m2", "kg_m2", "assumed",
               "area_vs_ref", "total_vs_ref", "gaps", "secs", "note"]
    lines = [
        "| " + " | ".join(columns) + " |",
        "|" + "---|" * len(columns),
        *("| " + " | ".join(str(r.get(c, "")) for c in columns) + " |" for r in rows),
    ]
    zero = sum(r.get("total_t") in ("0.0", "CRASH") for r in rows)
    summary = f"{len(rows)} sets, {zero} with no result (0 kg or crash)."
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("# Takeoff scorecard\n\n" + summary + "\n\n" + "\n".join(lines) + "\n")
    print()
    print("\n".join(lines))
    print(summary, f"Written to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "")
