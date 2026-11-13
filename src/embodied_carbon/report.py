"""One JSON result per drawing set, for the web app (and anyone else).

Everything the takeoff found: totals, the bill of quantities, categories,
notes on what was read or assumed, ranked swaps, and plan images with the
measured outlines on top. Results are cached by the PDF's SHA-256, so a
repeat run of the same file is instant.
"""

import base64
import hashlib
import json
import sys
from pathlib import Path

import pymupdf

from embodied_carbon.envelope import envelope_takeoff
from embodied_carbon.floors import split_by_floor
from embodied_carbon.fonts import readable
from embodied_carbon.steel import PILE_LENGTH_M
from embodied_carbon.ranges import carbon_range
from embodied_carbon.substitutions import rank_swaps

CACHE_DIR = Path(__file__).resolve().parents[2] / "data/out/cache"
VERSION = 14  # bump when the takeoff changes, so old cached results are ignored
IMAGE_WIDTH_PX = 1400


def file_hash(pdf_path):
    h = hashlib.sha256()
    with open(pdf_path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def plan_view(doc, page_index, outline_pt, faces_pt):
    """PNG of the plan around the building, plus the outline and interior
    wall faces in that image's pixels."""
    page = doc[page_index]
    xs = [x for x, _ in outline_pt]
    ys = [y for _, y in outline_pt]
    margin = 0.08 * max(max(xs) - min(xs), max(ys) - min(ys))
    clip = pymupdf.Rect(
        min(xs) - margin, min(ys) - margin, max(xs) + margin, max(ys) + margin
    )
    zoom = IMAGE_WIDTH_PX / clip.width
    # Drawing coordinates are in the unrotated page space; map them the way
    # the page is shown.
    m = page.rotation_matrix
    shown = clip * m
    shown.normalize()
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip)

    def px(x, y):
        p = pymupdf.Point(x, y) * m
        return [round((p.x - shown.x0) * zoom, 1), round((p.y - shown.y0) * zoom, 1)]

    faces = []
    for horizontal, lines in faces_pt.items():
        for c, a0, a1 in lines:
            if horizontal:
                faces.append(px(a0, c) + px(a1, c))
            else:
                faces.append(px(c, a0) + px(c, a1))
    return {
        "image": "data:image/png;base64,"
        + base64.b64encode(pix.tobytes("png")).decode(),
        "width": pix.width,
        "height": pix.height,
        "outline": [px(x, y) for x, y in outline_pt],
        "faces": faces,
    }


def build_report(pdf_path, engine="hybrid"):
    name = Path(pdf_path).stem
    pdf_path = readable(pdf_path)  # fixes sets whose text reads as gibberish
    r = envelope_takeoff(pdf_path, engine)
    total = r["total_kg"]
    boq, floors = split_by_floor(r["boq"], r["walls"], r["partitions"], r["sheets"])
    by_floor = {f: 0.0 for f in floors}
    for row in boq:
        by_floor[row["floor"]] += row["kgco2e"]
        row["by"] = "ai" if "by API" in (row.get("note") or "") else "rules"
    categories = {}
    for row in r["boq"]:
        categories[row["category"]] = (
            categories.get(row["category"], 0.0) + row["kgco2e"]
        )

    doc = pymupdf.open(pdf_path)
    storeys = r["walls"]["storeys"] if r["walls"] else []
    partitions = {s["page_index"]: s for s in r["partitions"]["storeys"]}
    plans = []
    for s in storeys:
        p = partitions.get(s["page_index"], {})
        view = plan_view(doc, s["page_index"], s["outline_pt"], p.get("faces_pt", {}))
        plans.append(
            view
            | {
                "title": s["plan"],
                "floor": s["floor"],
                "perimeter_m": s["perimeter_m"],
                "floor_area_m2": s["floor_area_m2"],
                "height_m": s["height_m"],
                "height_source": s["height_source"],
                "interior_m": p.get("length_m", 0.0),
            }
        )
    doc.close()

    not_counted = [
        f"{line['assembly']} {line['layer']}"
        for line in r["lines"]
        if not line["material"]
    ]
    assumed = sum(row["kgco2e"] for row in r["boq"] if row["status"] == "assumed")
    data = {
        "version": VERSION,
        "name": name,
        # "hybrid" only when Claude actually filled something in
        "engine": "hybrid" if r["api"] else "rules",
        "api": r["api"],
        "ai_reason": r["ai_reason"],
        "floors": floors,
        "by_floor": by_floor,
        "module": "A1-A3",
        "total_kg": total,
        "floor_area_m2": r["floor_area_m2"],
        "intensity": total / r["floor_area_m2"] if r["floor_area_m2"] else None,
        "assumed_share": assumed / total if total else 0.0,
        "gaps": r["gaps"],
        "pile_length_m": (r.get("pile") or {}).get("length_m", PILE_LENGTH_M),
        # page the pile length was read from; None = not on the drawings
        "pile_length_page": (r.get("pile") or {}).get("length_page"),
        "area_source": "measured to outside face"
        if r["walls"]
        else "read from drawing text",  # default; the app lets the user change it
        "sheets": [
            {"sheet_no": x["sheet_no"], "title": x["title"], "page": x["page"]}
            for x in r["sheets"]
            if x["sheet_no"]
        ],
        "categories": dict(sorted(categories.items(), key=lambda kv: -kv[1])),
        "boq": boq,
        "swaps": rank_swaps(boq, total),  # indices into the split boq sent
        "notes": r["notes"],
        "not_counted": not_counted,
        "areas_m2": r["areas"],
        "plans": plans,
    }
    # low/high over the products the drawings leave open (ranges.py)
    data["range"] = carbon_range(data)
    return data


def report(pdf_path, use_cache=True, engine="hybrid"):
    engine = "hybrid" if engine == "api" else engine  # old name
    key = file_hash(pdf_path) + ("" if engine == "rules" else f"-{engine}")
    cached = CACHE_DIR / f"{key}.json"
    if use_cache and cached.exists():
        data = json.loads(cached.read_text())
        if data.get("version") == VERSION:
            return data | {"cached": True}
    data = build_report(pdf_path, engine)
    if any(g["step"] == "api" for g in data["gaps"]):
        return data | {"cached": False}  # the API failed: try it again next time
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached.write_text(json.dumps(data))
    return data | {"cached": False}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python -m embodied_carbon.report <drawings.pdf>")

    data = report(sys.argv[1])
    print(f"{data['name']}: {data['total_kg']:.0f} kgCO2e A1-A3")
    for g in data["gaps"]:
        print(f"  GAP, not counted: {g['lost']} ({g['reason']})")
    print("Swaps, best first:")
    for s in data["swaps"]:
        print(f"  -{s['saved_kg']:>6.0f} kg ({s['saved_pct']:.1%})  {s['label']}")
    print(f"(cached: {data['cached']})")
