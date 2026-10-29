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
