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
import tempfile
import time
import uuid
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse

from embodied_carbon.ranges import apply_pile_sizes, apply_profile
from embodied_carbon.report import VERSION, report

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw"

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


def check_engine(engine):
    if engine not in ENGINES:
        raise HTTPException(400, f"engine must be one of {', '.join(ENGINES)}")


@app.get("/api/samples/{name}")
def sample(name: str, engine: str = "hybrid", profile: str = "", piles: str = ""):
    check_engine(engine)
    path = sample_sets().get(name)
    if path is None:  # only files we listed, never a path from the browser
        raise HTTPException(404, f"no drawing set called {name}")
    return with_profile(report(path, engine=engine), profile, piles)


@app.post("/api/takeoff")
def takeoff(file: UploadFile, engine: str = "hybrid", profile: str = "", piles: str = ""):
    """engine=hybrid (default): vector rules (+ wall model if installed),
    then Claude reads only what the rules couldn't (needs ANTHROPIC_API_KEY;
    without it, plain rules). engine=rules: never call Claude."""
    check_engine(engine)
    if not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(400, "upload a PDF drawing set")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / Path(file.filename).name
        path.write_bytes(file.file.read())
        try:
            data = report(path, engine=engine) | {"name": path.stem}
        except Exception as e:  # shown to the user as the reason
            raise HTTPException(
                422, f"could not read this drawing set: {type(e).__name__}: {e}"
            ) from e
    return with_profile(data, profile, piles)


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
