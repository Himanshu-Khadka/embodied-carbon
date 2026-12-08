"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { TopBar } from "@/components/TopBar";

// API page: make a key, then copy one of the setups below.

function Code({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="api-code">
      <pre>{children}</pre>
      <button
        className="link"
        onClick={() => navigator.clipboard.writeText(children).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export default function Developers() {
  const [site, setSite] = useState("https://<site>");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [made, setMade] = useState<{ key: string; id: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setSite(window.location.origin);
    fetch("/api/keys").then((r) => r.json()).then((d) => setEnabled(!!d.enabled)).catch(() => setEnabled(false));
  }, []);

  async function create() {
    setError("");
    const res = await fetch("/api/keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "API key" }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (res?.ok) setMade({ key: data.key, id: data.id });
    else setError(data.detail ?? "Could not make a key.");
  }

  const key = made?.key ?? "cl_...";

  return (
    <>
      <TopBar place="api" title="API" />
      <main>
        <div className="sheet api">
          <h1>Use Carbon Ledger from other tools</h1>

          <h2>Key</h2>
          {made ? (
            <>
              <Code>{made.key}</Code>
              <p className="api-note">Shown once. Key id <span className="code">{made.id}</span> (revoke it in <Link className="link" href="/settings">Settings</Link>).</p>
            </>
          ) : (
            <p>
              <button className="btn primary" onClick={create} disabled={enabled === false}>Create key</button>
              {enabled === false && <span className="api-note"> The API is off: set API_KEY_SECRET on the host.</span>}
            </p>
          )}
          {error && <p className="error" role="alert">{error}</p>}

          <h2>Endpoints</h2>
          <table className="plain api-table">
            <thead>
              <tr><th>Call</th><th>Does</th></tr>
            </thead>
            <tbody>
              <tr><td className="code">POST /api/v1/estimate</td><td>PDF in (upload or <span className="code">pdf_url</span>), A1–A3 estimate out. <span className="code">detail</span> = summary, rows or full.</td></tr>
              <tr><td className="code">POST /api/v1/materials</td><td>Material list in (no drawings: a deck, slab, garage, addition), A1–A3 estimate out.</td></tr>
              <tr><td className="code">GET /api/v1/me</td><td>Check a key.</td></tr>
              <tr><td className="code">GET /api/v1/openapi.json</td><td>OpenAPI spec, for ChatGPT actions, Postman and code generators.</td></tr>
              <tr><td className="code">POST /api/mcp</td><td>MCP server for Claude, Cursor and other AI tools.</td></tr>
            </tbody>
          </table>

          <h2>Upload a drawing set</h2>
          <Code>{`curl -X POST ${site}/api/v1/estimate \\
  -H "Authorization: Bearer ${key}" \\
  -F file=@drawings.pdf`}</Code>

          <h2>From a link</h2>
          <Code>{`curl -X POST ${site}/api/v1/estimate \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{"pdf_url": "https://example.com/drawings.pdf", "detail": "rows"}'`}</Code>

          <h2>A material list, no drawings</h2>
          <Code>{`curl -X POST ${site}/api/v1/materials \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{"name": "Deck", "items": [
        {"description": "2x6 decking", "qty": 120, "unit": "m"},
        {"description": "25 MPa concrete piers", "qty": 0.4, "unit": "m3"}]}'`}</Code>

          <h2>Claude Code, Cursor (remote MCP)</h2>
          <Code>{`claude mcp add --transport http carbon-ledger ${site}/api/mcp \\
  --header "Authorization: Bearer ${key}"`}</Code>
          <p className="api-note">Needs a public link to the PDF.</p>

          <h2>PDFs on your computer (local MCP)</h2>
          <p className="api-note">
            Download <a className="link" href="/carbon-ledger-mcp.mjs" download>carbon-ledger-mcp.mjs</a> (Node 20+, no packages), then:
          </p>
          <Code>{`claude mcp add carbon-ledger \\
  --env CARBON_LEDGER_API_KEY=${key} \\
  --env CARBON_LEDGER_URL=${site} \\
  -- node ~/Downloads/carbon-ledger-mcp.mjs`}</Code>
          <p className="api-note">Claude Desktop: add the same command, args and env under mcpServers in its config file.</p>

          <h2>Limits</h2>
          <p className="api-note">PDF up to 150 MB. A set takes 20 s to a few minutes. Estimates per key per hour are capped (see <span className="code">/api/v1/me</span>).</p>
        </div>
      </main>
    </>
  );
}
