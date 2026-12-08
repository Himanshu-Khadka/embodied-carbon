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

from embodied_carbon import region
from embodied_carbon.envelope import FACTORS_DIR, envelope_takeoff
from embodied_carbon.floors import split_by_floor, storey_name
from embodied_carbon.fonts import readable
from embodied_carbon.model_walls import drawn_walls
from embodied_carbon.openings3d import interior_doors
from embodied_carbon.piles import SIZES
from embodied_carbon.ranges import carbon_range
from embodied_carbon.scans import scan_info, vectorize
from embodied_carbon.specs import dwellings, stated_area
from embodied_carbon.stages import life_cycle
from embodied_carbon.stairs import plan_stairs
from embodied_carbon.steel import PILE_LENGTH_M
from embodied_carbon.substitutions import rank_swaps

CACHE_DIR = Path(__file__).resolve().parents[2] / "data/out/cache"
VERSION = 26  # bump when the takeoff changes, so old cached results are ignored
IMAGE_WIDTH_PX = 1400


def file_hash(pdf_path):
    h = hashlib.sha256()
    with open(pdf_path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def outline_edges(outline_pt, m_per_pt):
    """Sides of the outline, straight runs joined: (a, b, metres)."""
    pts = [tuple(p) for p in outline_pt]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    # drop corners where the outline carries straight on
    keep = []
    n = len(pts)
    for i, (x, y) in enumerate(pts):
        (px_, py_), (nx, ny) = pts[i - 1], pts[(i + 1) % n]
        cross = (x - px_) * (ny - y) - (y - py_) * (nx - x)
        if n < 4 or abs(cross) > 1e-6 * max(1.0, abs(nx - px_) + abs(ny - py_)) ** 2:
            keep.append((x, y))
    edges = []
    for i, a in enumerate(keep):
        b = keep[(i + 1) % len(keep)]
        metres = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5 * m_per_pt
        if metres >= 0.1:
            edges.append((a, b, metres))
    return edges


def plan_walls(outline_pt, perimeter_m, wall_type, pieces_pt, mm_per_pt):
    """Every wall the takeoff measured on a plan, in PDF points, with its
    length: outline sides (exterior) and paired face lines (interior)."""
    length_pt = sum(
        ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
        for a, b in zip(outline_pt, outline_pt[1:] + outline_pt[:1])
        if tuple(a) != tuple(b)
    )
    walls = []
    if length_pt:
        for a, b, metres in outline_edges(outline_pt, perimeter_m / length_pt):
            walls.append({"kind": "exterior", "type": wall_type, "pt": [a, b], "length_m": metres})
    for horizontal, c, a0, a1, gap, kind in pieces_pt or []:
        if (a1 - a0) * mm_per_pt < 250:
            continue  # stubs and line joins: counted, too small to click
        a, b = ((a0, c), (a1, c)) if horizontal else ((c, a0), (c, a1))
        walls.append(
            {
                "kind": "interior",
                "type": kind,
                "pt": [a, b],
                "length_m": (a1 - a0) * mm_per_pt / 1000,
                "thickness_mm": round(gap),
            }
        )
    return walls


def plan_extras(page: pymupdf.Page, outline_pt: list, perimeter_m: float) -> tuple[list[dict], list[dict]]:
    """Stair runs and interior doors on a measured plan, for the 3D model;
    never stops the report."""
    pts = [tuple(p) for p in outline_pt]
    length_pt = sum(((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5 for a, b in zip(pts, pts[1:] + pts[:1]))
    if not length_pt or not perimeter_m:
        return [], []
    mm_per_pt = perimeter_m * 1000 / length_pt
    try:
        return plan_stairs(page, pts, mm_per_pt), interior_doors(page, pts, mm_per_pt)
    except Exception:  # a picture aid: a failure here must not lose the takeoff
        return [], []


def plan_view(doc, page_index, outline_pt, faces_pt, walls=(), openings=(), drawn=(), stairs=(), doors=()):
    """PNG of the plan around the building, plus the outline, interior
    wall faces and each measured wall in that image's pixels."""
    page = doc[page_index]
    xs = [x for x, _ in outline_pt]
    ys = [y for _, y in outline_pt]
    margin = 0.08 * max(max(xs) - min(xs), max(ys) - min(ys))
    clip = pymupdf.Rect(min(xs) - margin, min(ys) - margin, max(xs) + margin, max(ys) + margin)
    # Drawing coordinates are in the unrotated page space; map them the way
    # the page is shown. The clip is given in shown space too.
    m = page.rotation_matrix
    shown = clip * m
    shown.normalize()
    shown &= page.rect  # the pixmap stops at the page edge
    zoom = IMAGE_WIDTH_PX / shown.width
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=shown)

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
        "image": "data:image/png;base64," + base64.b64encode(pix.tobytes("png")).decode(),
        "width": pix.width,
        "height": pix.height,
        # where the image sits on the page: page pt = px / zoom + origin. The 3D
        # model uses it to stack floors as the sheets place them.
        "origin_pt": [round(shown.x0, 2), round(shown.y0, 2)],
        "zoom": zoom,
        "outline": [px(x, y) for x, y in outline_pt],
        "faces": faces,
        "walls": [
            {k: v for k, v in w.items() if k != "pt"}
            | {"id": f"{page_index}-{i}", "line": px(*w["pt"][0]) + px(*w["pt"][1])}
            for i, w in enumerate(walls)
        ],
        # interior walls as drawn, for the 3D model only (model_walls.py):
        # [x0, y0, x1, y1, thickness mm] in image pixels
        "model_walls": [
            [min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]), t]
            for x0, y0, x1, y1, t in drawn
            for a, b in [(px(x0, y0), px(x1, y1))]
        ],
        # windows and doors found in the outside walls (3D model)
        "openings": [
            {k: v for k, v in o.items() if k != "pt"} | {"line": px(*o["pt"][0]) + px(*o["pt"][1])} for o in openings
        ],
        # stair runs (stairs.py), "line" from the first tread line to the last:
        # bottom to top when "direction" says which way the flight goes (3D model)
        "stairs": [
            {k: v for k, v in o.items() if k != "pt"} | {"line": px(*o["pt"][0]) + px(*o["pt"][1])} for o in stairs
        ],
        # hinged interior doors, shut: "line" from the hinge to the latch (3D model)
        "doors": [{"line": px(*o["pt"][0]) + px(*o["pt"][1])} for o in doors],
    }


def roof_shape(roof):
    """What the 3D model needs of the roof: main slope and overhang."""
    if not roof:
        return None
    return {
        "rise_per_12": roof.get("rise_per_12", 0.0),
        "slope": roof.get("slope"),
        "overhang_m": roof.get("overhang_m"),
        "plan_area_m2": roof.get("plan_area_m2"),
        "gable_span_m": roof.get("gable_span_m"),  # width of a gable end: which way the ridge runs
    }


def build_report(pdf_path, engine="hybrid"):
    name = Path(pdf_path).stem
    try:
        pdf_path = vectorize(pdf_path)  # scanned sheets rebuilt as vector sheets
        scan_error = None
    except Exception as e:  # a broken scan reader must not stop the takeoff
        scan_error = str(e) or type(e).__name__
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
        categories[row["category"]] = categories.get(row["category"], 0.0) + row["kgco2e"]

    doc = pymupdf.open(pdf_path)
    storeys = r["walls"]["storeys"] if r["walls"] else []
    inner = r["partitions"]["storeys"] if r["partitions"] else []
    by_page = {s["page_index"]: s for s in inner}
    plans = []
    for k, s in enumerate(storeys):
        # same plans in the same order; pages alone can hold two views
        same = len(inner) == len(storeys)
        p = inner[k] if same else by_page.get(s["page_index"], {})
        walls = plan_walls(
            s["outline_pt"],
            s["perimeter_m"],
            s.get("wall_type"),
            p.get("pieces_pt"),
            p.get("mm_per_pt", 0.0),
        )
        view = plan_view(
            doc,
            s["page_index"],
            s["outline_pt"],
            p.get("faces_pt", {}),
            walls,
            s.get("openings_pt", []),
            drawn_walls(doc[s["page_index"]], s["outline_pt"], s["perimeter_m"]),
            *plan_extras(doc[s["page_index"]], s["outline_pt"], s["perimeter_m"]),
        )
        plans.append(
            view
            | {
                "title": s["plan"],
                "floor": s["floor"],
                "storey": storey_name(s["floor"]),  # floor name the BoQ rows use
                "perimeter_m": s["perimeter_m"],
                "floor_area_m2": s["floor_area_m2"],
                "height_m": s["height_m"],
                "height_source": s["height_source"],
                "interior_m": p.get("length_m", 0.0),
                # interior metres per wall type, as counted (pieces can differ)
                "interior_by_type_m": p.get("lengths_m", {}),
                "page": s["page_index"] + 1,
            }
        )
    doc.close()

    not_counted = [f"{line['assembly']} {line['layer']}" for line in r["lines"] if not line["material"]]
    assumed = sum(row["kgco2e"] for row in r["boq"] if row["status"] == "assumed")
    scan = scan_info(pdf_path)
    scanned = [i + 1 for i in scan["pages"]]
    notes, gaps = list(r["notes"]), list(r["gaps"])
    if scanned:
        notes.insert(
            0,
            f"{len(scanned)} of {len(r['sheets'])} sheets are scans (pictures, no "
            "vector lines): text read by OCR and lines traced off the picture, "
            "so check the plan outlines and the quantities read from them",
        )
    if scan_error:
        gaps.append(
            {
                "step": "scan",
                "lost": "scanned sheets (pictures) not read",
                "reason": f"the scan reader failed: {scan_error}",
                "action": "enter the floor area under project facts for a rough estimate",
            }
        )
    if scan["partial"]:
        pages = ", ".join(str(i + 1) for i in scan["partial"])
        gaps.append(
            {
                "step": "scan",
                "lost": f"notes and dimensions on page{'s' if len(scan['partial']) > 1 else ''} {pages}",
                "reason": "scanned set too big to read every sheet in the time allowed; "
                "plans, sections and notes were read first, these sheets only for their title and lines",
                "action": "upload the vector PDF from the CAD program if there is one",
            }
        )
    data = {
        "version": VERSION,
        # 1-based pages that were pictures and were read off the scan
        "scanned_pages": scanned,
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
        "gaps": gaps,
        "pile_length_m": (r.get("pile") or {}).get("length_m", PILE_LENGTH_M),
        # page the pile length was read from; None = not on the drawings
        "pile_length_page": (r.get("pile") or {}).get("length_page"),
        # pile types, each with its sizes and where they came from (piles.py)
        "piles": pile_list(r.get("pile_types") or [], boq),
        "area_source": "measured to outside face"
        if r["walls"]
        else "read from drawing text",  # default; the app lets the user change it
        # what the drawings themselves state, to check the measurement against:
        # {"m2", "page", "words"} and {"n", "page", "words"}; None when not stated
        "area_stated": stated_area(pdf_path),
        "dwellings": dwellings(pdf_path, tuple(s["page_index"] + 1 for s in storeys)),
        "sheets": [
            {"sheet_no": x["sheet_no"], "title": x["title"], "page": x["page"]} for x in r["sheets"] if x["sheet_no"]
        ],
        "categories": dict(sorted(categories.items(), key=lambda kv: -kv[1])),
        "boq": boq,
        "swaps": rank_swaps(boq, total),  # indices into the split boq sent
        "notes": notes,
        "not_counted": not_counted,
        "areas_m2": r["areas"],
        "plans": plans,
        "roof": roof_shape(r.get("roof")),
    }
    # low/high over the products the drawings leave open (ranges.py)
    data["range"] = carbon_range(data)
    # A4-C4 beside the A1-A3 headline (stages.py); adds per-unit stages to rows
    data["stages"] = life_cycle(boq, r["floor_area_m2"])
    if data["stages"]["not_estimated_kg"] > 0:
        gaps.append(
            {
                "step": "stages",
                "lost": "stages after A1-A3 for " + ", ".join(data["stages"]["not_estimated"]),
                "reason": "no mass or service life on file for these rows",
                "action": "A1-A3 counted, A4-C4 left out for them",
            }
        )
    return data


def pile_list(types, boq):
    """Pile types for the report, each pointing at its BoQ row."""
    rows = {row.get("pile_type"): i for i, row in enumerate(boq) if row.get("pile_type")}
    keep = ("id", "label", "count", "load_kN", *SIZES, "kg_each", "from")
    return [{k: t[k] for k in keep} | {"row": rows.get(t["id"])} for t in types]


def with_region(data):
    """The report with the region whose carbon factors it used, and the materials
    that fell back to a Canadian factor because the region has none on file."""
    code = region.current()
    local = region.local_keys(FACTORS_DIR)
    used = {"concrete" if r["material"] == "concrete" else r.get("factor_key") or r["material"] for r in data["boq"]}
    return data | {"region": {"code": code, "name": region.REGIONS[code],
                              "canadian": [] if code == "CA" else sorted(used - local)}}


def report(pdf_path, use_cache=True, engine="hybrid"):
    """Uses the carbon factors of the region in force (region.use)."""
    engine = "hybrid" if engine == "api" else engine  # old name
    key = file_hash(pdf_path) + ("" if engine == "rules" else f"-{engine}")
    key += "" if region.current() == "CA" else f"-{region.current().lower()}"
    cached = CACHE_DIR / f"{key}.json"
    if use_cache and cached.exists():
        data = json.loads(cached.read_text())
        if data.get("version") == VERSION:
            return data | {"cached": True}
    data = with_region(build_report(pdf_path, engine))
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
