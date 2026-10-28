"""Web app: upload a drawing set, see the carbon, try swaps (Phase 4).

Run from the repo root:
    uv run uvicorn embodied_carbon.web:app --reload
then open http://127.0.0.1:8000
"""

import tempfile
from pathlib import Path

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import FileResponse

from embodied_carbon.report import report

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw"
PAGE = Path(__file__).with_name("static") / "index.html"

app = FastAPI(title="Embodied carbon takeoff")


def sample_sets():
    """Drawing sets already in data/raw: {name: path}."""
    found = {}
    for path in sorted(RAW.rglob("*_Drawings*.pdf")):
        if "List" not in path.name:
            found[path.stem.replace("_Drawings", "").replace("_R1", "")] = path
    return found


@app.get("/")
def index():
    return FileResponse(PAGE)


@app.get("/api/samples")
def samples():
    return sorted(sample_sets())


@app.get("/api/samples/{name}")
def sample(name: str):
    path = sample_sets().get(name)
    if path is None:  # only files we listed, never a path from the browser
        raise HTTPException(404, f"no drawing set called {name}")
    return report(path)


@app.post("/api/takeoff")
def takeoff(file: UploadFile):
    if not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(400, "upload a PDF drawing set")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / Path(file.filename).name
        path.write_bytes(file.file.read())
        try:
            return report(path) | {"name": path.stem}
        except Exception as e:  # shown to the user as the reason
            raise HTTPException(
                422, f"could not read this drawing set: {type(e).__name__}: {e}"
            ) from e
