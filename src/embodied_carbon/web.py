"""Takeoff engine API. The web app in web/ (Node.js) is the front end and
calls this; nothing here serves pages.

Run from the repo root:
    uv run uvicorn embodied_carbon.web:app --port 8000
then start the front end (see web/README.md).
"""

import hmac
import json
import logging
import os
import re
import shutil
import tempfile
import time
import uuid
from pathlib import Path

import pymupdf
from fastapi import FastAPI, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response

from embodied_carbon import region as regions
from embodied_carbon.ranges import apply_pile_sizes, apply_profile
from embodied_carbon.report import CACHE_DIR, VERSION, file_hash, report

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw"

# Uploaded sets the front end asked to keep (keep=1), named by their SHA-256, on
# the same volume as the cache. A source link in the report opens the page a
# number came from. The front end deletes one when no project uses it any more.
DRAWINGS_DIR = CACHE_DIR.parent / "drawings"
SHA = re.compile(r"[0-9a-f]{64}")
PAGE_LONG_SIDE_PX = 3000  # enough to read dimension text zoomed in; the long side, so an odd page can't ask for a huge picture

# When set, every call must carry it in X-Engine-Token (the engine is then
# safe to run on a public port; only the front end knows the token).
TOKEN = os.environ.get("ENGINE_TOKEN", "")

app = FastAPI(title="Embodied carbon takeoff engine", docs_url=None, redoc_url=None)


log = logging.getLogger("engine")


@app.middleware("http")
async def check_token(request: Request, call_next):
    """Refuse calls without the token, and log every call as one JSON line."""
    start = time.monotonic()
    rid = request.headers.get("x-request-id", "")[:64] or uuid.uuid4().hex[:12]
    given = request.headers.get("x-engine-token", "")
    if TOKEN and not hmac.compare_digest(given.encode(), TOKEN.encode()):
        response = JSONResponse({"detail": "wrong engine token"}, status_code=401)
    else:
        response = await call_next(request)
    response.headers["x-request-id"] = rid
    fields = {
        "rid": rid,
        "method": request.method,
        "path": request.url.path,  # no query: it can carry builder profiles
        "status": response.status_code,
        "ms": round((time.monotonic() - start) * 1000),
    }
    log.info("request", extra={"fields": fields})
    return response


def sample_sets():
    """Drawing sets already in data/raw: {name: path}."""
    found = {}
    for path in sorted(RAW.rglob("*_Drawings*.pdf")):
        if "List" not in path.name:
            found[path.stem.replace("_Drawings", "").replace("_R1", "")] = path
    return found


@app.get("/api/health")
def health():
    from embodied_carbon import api, wallnet
    from embodied_carbon.walls import wallnet_mode as wall_mode

    key = os.environ.get("ANTHROPIC_API_KEY", "")
    return {
        "ok": True,
        "version": VERSION,
        "wall_model": wallnet.available(),  # model file found and loadable
        # the model is used only when EC_WALLNET is auto or 1 (non-commercial
        # training data: keep it off for paying customers)
        "wall_model_on": wallnet.available() and wall_mode() != "0",
        "api_key": api.available(),
        # Console API keys start sk-ant-api; anything else won't work
        "api_key_looks_valid": key.startswith("sk-ant-api"),
    }


@app.get("/api/samples")
def samples():
    return sorted(sample_sets())


ENGINES = ("hybrid", "rules", "api")  # api = old name for hybrid


def with_profile(data, profile, piles=""):
    """profile: a builder spec profile as JSON (see ranges.apply_profile).
    piles: pile sizes the user entered, as JSON {"all": {...}, "P1": {...}}
    (see ranges.apply_pile_sizes); these win over the profile and drawings."""
    if profile:
        try:
            data = apply_profile(data, json.loads(profile))
        except (ValueError, AttributeError, TypeError) as e:
            raise HTTPException(400, f"builder profile: {e}") from e
    if piles:
        try:
            data = apply_pile_sizes(data, json.loads(piles))
        except (ValueError, AttributeError, TypeError) as e:
            raise HTTPException(400, f"pile sizes: {e}") from e
    return data


def in_region(code):
    """The region whose carbon factors this request uses (CA, US or EU)."""
    if code not in regions.REGIONS:
        raise HTTPException(400, f"region must be one of {', '.join(regions.REGIONS)}")
    return regions.use(code)


def check_engine(engine):
    if engine not in ENGINES:
        raise HTTPException(400, f"engine must be one of {', '.join(ENGINES)}")


def sample_path(name):
    path = sample_sets().get(name)
    if path is None:  # only files we listed, never a path from the browser
        raise HTTPException(404, f"no drawing set called {name}")
    return path


@app.get("/api/samples/{name}")
def sample(name: str, engine: str = "hybrid", profile: str = "", piles: str = "", region: str = "CA"):
    check_engine(engine)
    with in_region(region):
        return with_profile(report(sample_path(name), engine=engine), profile, piles)


@app.get("/api/samples/{name}/pdf")
def sample_pdf(name: str):
    return FileResponse(sample_path(name), media_type="application/pdf")


@app.get("/api/samples/{name}/page/{n}")
def sample_page(name: str, n: int):
    return page_png(sample_path(name), n)


def kept_path(sha):
    """A kept drawing set. Only a full hash is looked up, never a path."""
    if not SHA.fullmatch(sha) or not (DRAWINGS_DIR / f"{sha}.pdf").is_file():
        raise HTTPException(404, "no such drawing set")
    return DRAWINGS_DIR / f"{sha}.pdf"


def page_png(path, n):
    """Page n (from 1) of a PDF as a PNG."""
    with pymupdf.open(path) as doc:
        if not 1 <= n <= doc.page_count:
            raise HTTPException(404, f"no page {n} in this drawing set")
        page = doc[n - 1]
        zoom = PAGE_LONG_SIDE_PX / max(page.rect.width, page.rect.height)
        png = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom)).tobytes("png")
    return Response(png, media_type="image/png")


MAX_BOXES = 200  # a tag like "W2" can sit on a plan dozens of times; more than this is noise


def page_find(path, n, q, tag):
    """Where on page n (from 1) a report row's source is written, so the page
    view can box it: the row's own words `q` as drawn, else the whole-word
    `tag` (W2, WB01). Boxes are [x0, y0, x1, y1] as fractions of the page."""
    with pymupdf.open(path) as doc:
        if not 1 <= n <= doc.page_count:
            raise HTTPException(404, f"no page {n} in this drawing set")
        page = doc[n - 1]
        found = page.search_for(q[:200]) if q.strip() else []
        if not found and tag:
            found = [pymupdf.Rect(w[:4]) for w in page.get_text("words") if w[4] == tag]
        w, h = page.rect.width, page.rect.height
        shown = [r * page.rotation_matrix for r in found[:MAX_BOXES]]  # as the page picture shows it
        return {"boxes": [[r.x0 / w, r.y0 / h, r.x1 / w, r.y1 / h] for r in shown]}


@app.get("/api/samples/{name}/find/{n}")
def sample_find(name: str, n: int, q: str = "", tag: str = ""):
    return page_find(sample_path(name), n, q, tag)


@app.get("/api/drawings/{sha}/find/{n}")
def drawing_find(sha: str, n: int, q: str = "", tag: str = ""):
    return page_find(kept_path(sha), n, q, tag)


@app.get("/api/drawings")
def drawings_kept():
    """Every kept set and how long ago it was last uploaded, so the front end can
    delete the ones no project points at (web/lib/drawings.ts, sweep)."""
    now = time.time()
    found = DRAWINGS_DIR.glob("*.pdf") if DRAWINGS_DIR.is_dir() else []
    return [{"sha": p.stem, "age_s": max(0, round(now - p.stat().st_mtime))} for p in found]


@app.get("/api/drawings/{sha}/pdf")
def drawing_pdf(sha: str):
    return FileResponse(kept_path(sha), media_type="application/pdf")


@app.get("/api/drawings/{sha}/page/{n}")
def drawing_page(sha: str, n: int):
    return page_png(kept_path(sha), n)


@app.delete("/api/drawings/{sha}")
def drawing_delete(sha: str):
    """Safe to repeat: deleting a set that is already gone is fine."""
    if not SHA.fullmatch(sha):
        raise HTTPException(404, "no such drawing set")
    (DRAWINGS_DIR / f"{sha}.pdf").unlink(missing_ok=True)
    return {"ok": True}


@app.post("/api/takeoff")
def takeoff(
    file: UploadFile,
    engine: str = "hybrid",
    profile: str = "",
    piles: str = "",
    keep: bool = False,
    region: str = "CA",
):
    """engine=hybrid (default): vector rules (+ wall model if installed),
    then Claude reads only what the rules couldn't (needs ANTHROPIC_API_KEY;
    without it, plain rules). engine=rules: never call Claude.
    keep=1: keep the PDF (see DRAWINGS_DIR); the answer carries its file_sha."""
    check_engine(engine)
    with in_region(region):
        return read_upload(file, engine, profile, piles, keep)


def read_upload(file, engine, profile, piles, keep):
    kind = Path(file.filename or "").suffix.lower()
    if kind not in (".pdf", ".ifc"):
        raise HTTPException(400, "upload a PDF drawing set or an IFC model")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / Path(file.filename).name
        path.write_bytes(file.file.read())
        if kind == ".ifc":  # a BIM model: read through the material list, nothing kept
            from embodied_carbon import ifc

            try:
                return ifc.report_ifc(path)
            except Exception as e:  # shown to the user as the reason
                raise HTTPException(422, f"could not read this model: {type(e).__name__}: {e}") from e
        try:
            data = report(path, engine=engine) | {"name": path.stem}
        except Exception as e:  # shown to the user as the reason
            raise HTTPException(
                422, f"could not read this drawing set: {type(e).__name__}: {e}"
            ) from e
        data = with_profile(data, profile, piles)
        if keep:  # only a set that could be read, and only once the answer is ready
            sha = file_hash(path)
            DRAWINGS_DIR.mkdir(parents=True, exist_ok=True)
            dest = DRAWINGS_DIR / f"{sha}.pdf"
            if dest.exists():
                dest.touch()  # uploaded again: it counts as new for the sweep
            else:  # whole file or nothing: another request may be reading the folder
                part = dest.with_suffix(".part")
                shutil.copyfile(path, part)
                part.replace(dest)
            data["file_sha"] = sha
    return data


# ------------------------------------------------------- material lists
# Anything that is not a house drawing set: a deck, a slab, a garage, an
# addition or a renovation, entered as a list of materials (items.py).

MAX_ITEMS = 500


@app.get("/api/items/catalogue")
def items_catalogue():
    from embodied_carbon import items

    return {"materials": items.catalogue(), "templates": items.templates()}


@app.post("/api/items/template")
async def items_template(request: Request):
    from embodied_carbon import items

    body = await json_body(request)
    try:
        rows = items.template_rows(str(body.get("id", "")), body.get("params") or {})
    except items.Gap as g:
        raise HTTPException(400, f"{g.reason}: {g.action}") from g
    return {"rows": rows}


@app.post("/api/items")
async def items_estimate(request: Request):
    """Body: {"name": str, "floor_area_m2": number|null, "items": [...]}; see items.py."""
    from embodied_carbon import items

    body = await json_body(request)
    rows = body.get("items")
    if not isinstance(rows, list) or not rows:
        raise HTTPException(400, "send at least one row in items")
    if len(rows) > MAX_ITEMS:
        raise HTTPException(400, f"at most {MAX_ITEMS} rows per estimate")
    if not all(isinstance(r, dict) for r in rows):
        raise HTTPException(400, "each row must be an object")
    name = str(body.get("name") or "Material list").strip()[:120] or "Material list"
    area = body.get("floor_area_m2")
    try:
        area = float(area) if area not in (None, "") else None
    except (TypeError, ValueError) as e:
        raise HTTPException(400, "floor_area_m2 must be a number") from e
    if area is not None and not (0 < area < 1e6):
        area = None
    return items.estimate(rows, name, area)


async def json_body(request: Request):
    try:
        body = await request.json()
    except ValueError as e:
        raise HTTPException(400, "send JSON") from e
    if not isinstance(body, dict):
        raise HTTPException(400, "send a JSON object")
    return body
