# Web app (Node.js / Next.js)

The front end and public API. It does no PDF work itself: it checks the
upload, then hands it to the Python takeoff engine (`src/embodied_carbon/web.py`)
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

- Both together: `docker compose up --build` from the repo root.
- Split: front end on any Node host (`npm run build && node .next/standalone/server.js`,
  or `web/Dockerfile`); engine from `Dockerfile.engine` on a container host. Set
  `ENGINE_URL` on the front end. Keep the engine private; only the front end calls it.
- Drawing sets are 20-80 MB, so use a host that allows big uploads and
  ~60 s+ requests (Render, Railway, Fly.io, a VPS). Vercel's 4.5 MB body limit is too small.
