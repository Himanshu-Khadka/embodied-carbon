# Web app (Carbon Ledger, Node.js / Next.js)

The front end and public API. It does no PDF work itself: it checks the
upload, then hands it to the Python engine (`src/embodied_carbon/web.py`)
over HTTP. All edits, swaps, project facts and the CSV run in the browser.

## Run locally

```sh
# terminal 1, repo root: the engine
uv run uvicorn embodied_carbon.web:app --port 8000

# terminal 2: the front end
cd web
npm install
npm run dev        # http://localhost:3000
```

`ENGINE_URL` tells the front end where the engine is (default `http://127.0.0.1:8000`).

## Public API

For other apps and AI tools. Signed-in users make a key on `/developers`.

- `POST /api/v1/estimate`: PDF upload (`file`) or JSON `{"pdf_url": "https://..."}`, answers the
  A1-A3 estimate. `detail=summary|rows|full`. `piles={"all": {"length_m": 7.5}, "P2": {"helices": 2}}`
  sets screw pile sizes per type (types are listed under `screw_piles` in every answer).
- `GET /api/v1/me`: check a key. `GET /api/v1/openapi.json`: OpenAPI spec.
- `POST /api/mcp`: MCP server (tools `estimate_embodied_carbon`, `explain_method`).
- `public/carbon-ledger-mcp.mjs`: local MCP server for PDFs on your own computer (stdio, no packages).

Keys are signed, not stored (no database yet). Env vars on the host:

- `API_KEY_SECRET`: signs keys (16+ characters, `openssl rand -hex 32`). Falls back to `AUTH_SECRET`.
  No secret = API off. Changing it revokes every key.
- `API_KEYS_REVOKED`: comma-separated key ids to block (the id is shown when the key is made).
- `API_RATE_PER_HOUR`: estimates per key per hour (default 30).

`pdf_url` must be public https; local and private network addresses are refused.

## Test

```sh
npm test           # maths + API routes, no engine needed
npm run typecheck
```

## Host

Live setup (Hostinger):

- Front end: Node.js website on the Business plan, built from this `web/`
  folder. Env vars: `ENGINE_URL=http://<vps ip>:8710`, `ENGINE_TOKEN=<secret>`.
- Engine: Docker on the VPS from `deploy/engine.compose.yml`, image
  `ghcr.io/himanshu-khadka/embodied-carbon-engine` built by
  `.github/workflows/engine-image.yml` on every push. Same `ENGINE_TOKEN`.
  The engine refuses any call without the token.

Other options: `docker compose up --build` from the repo root runs both on one
machine. Drawing sets are 20-80 MB, so avoid hosts with small upload limits
(Vercel's is 4.5 MB).
