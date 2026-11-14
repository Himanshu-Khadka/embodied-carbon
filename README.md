# Carbon Ledger

Reads a residential drawing set (vector or scanned PDF), measures the materials, and estimates
embodied carbon (A1-A3, with A4-C4 where enabled). Every number is traced to a sheet and page,
and every assumed number is labelled.

## How it fits together

```
browser ──https──> web/  (Next.js: pages, accounts, public API)  ──> engine (Python, FastAPI)
                                                                     src/embodied_carbon/
```

- **web/** is the only part users talk to. It checks uploads and sign-ins, then hands the PDF to the engine.
  See [web/README.md](web/README.md).
- **src/embodied_carbon/** is the takeoff engine: PDF reading, wall/roof/slab measuring, schedules,
  carbon factors. It runs as a private API (`embodied_carbon.web:app`) that only the web app calls.
- **data/factors/** holds the carbon factors with their EPD source, module, region and expiry.
- **tests/** are the engine tests. Tests that need the CMHC drawing sets skip themselves when
  `data/raw` is missing (those sets are licensed and never committed).

## Run it locally

Needs [uv](https://docs.astral.sh/uv/) and Node 22.

```sh
uv sync
uv run uvicorn embodied_carbon.web:app --port 8000     # engine

cd web && npm install && npm run dev                    # http://localhost:3000
```

Or both at once with Docker: `docker compose up --build`.

## Checks

The same checks run in GitHub Actions on every pull request (`.github/workflows/ci.yml`).

```sh
uv run ruff check src tests scripts && uv run pytest -q          # engine
cd web && npm run lint && npm run typecheck && npm test          # web
```

## Settings and secrets

Secrets live only in the host's environment settings, never in git. Each one is described in
[web/README.md](web/README.md) (web) and `deploy/engine.compose.yml` (engine).

## Licences to sort out before selling

- **PyMuPDF is AGPL-3.0.** Running it behind a paid web service can oblige us to publish our source.
  Either buy an Artifex commercial licence or swap to a permissive PDF library before charging money.
- The wall model (`wallnet`) was trained on non-commercial data; it is off by default.
- CMHC drawing sets are for testing only; see the notes in `data/raw` handling.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to work on the code.
