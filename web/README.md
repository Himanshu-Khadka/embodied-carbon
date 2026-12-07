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

## Accounts

Real accounts live in MySQL (Hostinger includes MySQL/MariaDB with the web plan, on the same
machine as the site, so no extra service or bill). Passwords are hashed with scrypt; the session
cookie holds a random token and the database keeps only its SHA-256.

| Env var | What it does |
|---|---|
| `DATABASE_URL` | `mysql://user:password@host:3306/database`. Turns accounts on. |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | The same thing in parts, instead of `DATABASE_URL`. Easier when the password has `@ # /` in it. `DB_HOST` (default `127.0.0.1`) and `DB_PORT` (3306) only if different. |
| `APP_URL` | `https://your-site`, used in emailed links (required in production). |
| `SMTP_URL`, `MAIL_FROM` | Outgoing email for reset and email-check links, e.g. `smtps://user:pw@smtp.hostinger.com:465`. Without it, reset by email is off. |
| `SIGNUP` | `open` (default) or `closed`. |
| `AUTH_DISABLED` | `1` opens a production site with no database to everyone. Never on a public site. |
| `DB_MIGRATE_ON_START` | `0` stops the server applying migrations at start; run `npm run db:migrate` yourself. |

On Hostinger: hPanel, Websites, the site, Node.js, Environment variables. Add `DB_NAME` and `DB_USER`
(both look like `u123456789_name`, shown under Databases), `DB_PASSWORD` and `APP_URL`, then redeploy.
The tables are made on the first start. If the database does not answer, the site stays up and the
sign-in page and `/api/health` say why (wrong password, wrong name, host not reachable).

Without a database: the old `AUTH_USERS` gate still works if set; otherwise development is open
and production refuses everyone. Limits: 8 wrong passwords per email or 30 per address in 15
minutes, 5 sign-ups per address per hour, 3 reset emails per email per hour.

Settings (`/settings`): profile, password, report defaults (jurisdiction; screw pile length used
only where the drawings leave it out), API keys, signed-in devices, delete account.

Saved projects: every report a signed-in user gets is stored (gzipped engine JSON) and listed on the
start page, so it opens again without re-reading the PDF. Edits and swaps are not saved yet. The free
plan keeps the newest 100 (`lib/plans.ts`).

Kept drawings: with accounts on, the engine keeps each uploaded PDF on its `data/out` volume, named by
SHA-256 (`projects.pdf_sha`), so a source link in the report can show the page a number came from
(`/api/source/...`, the owner only). The PDF is deleted when the last project pointing at it is deleted,
falls off the plan's limit, or its account is deleted. After every read a sweep also deletes PDFs older than
an hour that no project points at (a read that timed out or was cancelled, a delete the engine missed).
Say all this in the privacy notice before taking customers.

Schema changes are numbered entries in `db/migrations.mjs`; the server applies new ones when it starts.

Local database: `docker run -d -e MYSQL_ROOT_PASSWORD=pw -e MYSQL_DATABASE=carbon -p 3306:3306 mysql:8.4`,
then `DATABASE_URL=mysql://root:pw@127.0.0.1:3306/carbon npm run dev`. Database tests run when
`TEST_DATABASE_URL` points at an empty database (CI does this).

## Public API

For other apps and AI tools. Signed-in users make a key on `/developers`.

- `POST /api/v1/estimate`: PDF upload (`file`) or JSON `{"pdf_url": "https://..."}`, answers the
  A1-A3 estimate. `detail=summary|rows|full`. `piles={"all": {"length_m": 7.5}, "P2": {"helices": 2}}`
  sets screw pile sizes per type (types are listed under `screw_piles` in every answer).
- `GET /api/v1/me`: check a key. `GET /api/v1/openapi.json`: OpenAPI spec.
- `POST /api/mcp`: MCP server (tools `estimate_embodied_carbon`, `explain_method`).
- `public/carbon-ledger-mcp.mjs`: local MCP server for PDFs on your own computer (stdio, no packages).

With accounts (`DATABASE_URL`), keys are stored as SHA-256 hashes; each user makes, names and revokes
them in Settings, and deleting the account kills its keys. Without a database, keys are signed instead
(old setup). Env vars on the host:

- `API_KEY_SECRET`: (no-database setup only) signs keys (16+ characters, `openssl rand -hex 32`). Falls back to `AUTH_SECRET`.
  No secret = API off. Changing it revokes every key.
- `API_KEYS_REVOKED`: comma-separated key ids to block (the id is shown when the key is made).
- `API_RATE_PER_HOUR`: estimates per key per hour (default 30).

`pdf_url` must be public https; local and private network addresses are refused.

## Test

```sh
npm run lint
npm run typecheck
npm test           # maths, API routes, security rules, engine TLS; no engine needed
```

## Security

- **Headers** (`lib/security.ts`, `next.config.ts`): every page gets a Content Security Policy with a fresh
  script nonce, so only our own scripts run; framing is blocked; HSTS in production.
- **CSRF** (`proxy.ts`): a form post or fetch that changes something must come from a page on this site
  (checked with the `Origin` header). API-key routes skip this because they don't use cookies.
- **Logs** (`lib/log.ts`): one JSON line per event. Fields named like passwords, tokens or keys are
  replaced with `[redacted]`. `LOG_LEVEL=debug|info|warn|error`.
- **Engine link**: HTTPS with the engine's own certificate pinned (below).

### Encrypt the engine link

The engine runs on a VPS that has no domain of its own, so it uses a self-signed certificate and the web
app trusts exactly that certificate (pinning). Once, on the VPS:

```sh
mkdir -p /root/ec-tls && cd /root/ec-tls
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 825 \
  -keyout engine.key -out engine.crt -subj "/CN=carbon-engine" \
  -addext "subjectAltName=IP:<vps ip>"
chmod 600 engine.key
base64 -w0 engine.crt; echo     # copy this line for ENGINE_CA
```

Then:

1. Engine (VPS Docker project env): `ENGINE_TLS_CERT=/app/tls/engine.crt`, `ENGINE_TLS_KEY=/app/tls/engine.key`, redeploy.
2. Website env: `ENGINE_URL=https://<vps ip>:8710`, `ENGINE_CA=<the base64 line>`, redeploy.
3. `/api/health` on the website should answer `"ok": true`. The certificate is public; the key never leaves the VPS.

Renew before the 825 days run out by repeating the steps.

## Host

Live setup (Hostinger):

- Front end: Node.js website on the Business plan, built from this `web/`
  folder. Env vars: `ENGINE_URL=https://<vps ip>:8710`, `ENGINE_TOKEN=<secret>`, `ENGINE_CA=<cert>`,
  optional `APP_URL=https://<public site>` (extra allowed origin for the CSRF check).
- Engine: Docker on the VPS from `deploy/engine.compose.yml`, image
  `ghcr.io/himanshu-khadka/embodied-carbon-engine` built by
  `.github/workflows/engine-image.yml` on every push. Same `ENGINE_TOKEN`.
  The engine refuses any call without the token.

Other options: `docker compose up --build` from the repo root runs both on one
machine. Drawing sets are 20-80 MB, so avoid hosts with small upload limits
(Vercel's is 4.5 MB).
