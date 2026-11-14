#!/usr/bin/env node
// Carbon Ledger MCP server for files on your own computer (stdio).
// The site's remote MCP (/api/mcp) needs a public link to the PDF; this one also
// takes a local path and uploads the file. No packages needed, Node 20+.
//
//   CARBON_LEDGER_API_KEY=cl_...  (from the site's API page)
//   CARBON_LEDGER_URL=https://blue-lobster-658967.hostingersite.com  (optional)
//
// Claude Code:
//   claude mcp add carbon-ledger --env CARBON_LEDGER_API_KEY=cl_... -- node /path/to/carbon-ledger-mcp.mjs
// Claude Desktop / Cursor (mcpServers in the app's config JSON):
//   "carbon-ledger": { "command": "node", "args": ["/path/to/carbon-ledger-mcp.mjs"],
//                      "env": { "CARBON_LEDGER_API_KEY": "cl_..." } }

import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { createInterface } from "node:readline";

const SITE = (process.env.CARBON_LEDGER_URL || "https://blue-lobster-658967.hostingersite.com").replace(/\/$/, "");
const KEY = process.env.CARBON_LEDGER_API_KEY || "";
const auth = { authorization: `Bearer ${KEY}` };
const TIMEOUT = 6 * 60 * 1000;

const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const log = (...a) => process.stderr.write(a.join(" ") + "\n"); // stdout is for the protocol only
const text = (t, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError } : {}) });

/** Forward a JSON-RPC call to the site's remote MCP endpoint. */
async function remote(method, params) {
  const res = await fetch(`${SITE}/api/mcp`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `Carbon Ledger answered ${res.status}`);
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

async function uploadEstimate(path, args) {
  const full = resolve(path.replace(/^~(?=\/)/, process.env.HOME || "~"));
  const info = await stat(full).catch(() => null);
  if (!info?.isFile()) return text(`No file at ${full}.`, true);
  if (!full.toLowerCase().endsWith(".pdf")) return text("The file must be a PDF drawing set.", true);
  const form = new FormData();
  form.append("file", await openAsBlob(full, { type: "application/pdf" }), basename(full));
  form.append("detail", args.detail === "rows" ? "rows" : "summary");
  if (args.profile) form.append("profile", JSON.stringify(args.profile));
  if (args.piles) form.append("piles", JSON.stringify(args.piles));
  const res = await fetch(`${SITE}/api/v1/estimate`, { method: "POST", headers: auth, body: form, signal: AbortSignal.timeout(TIMEOUT) });
  const body = await res.json().catch(() => ({ detail: `Carbon Ledger answered ${res.status}` }));
  if (!res.ok) return text(body.detail || `Carbon Ledger answered ${res.status}`, true);
  return { ...text(JSON.stringify(body)), structuredContent: body };
}

async function handle(msg) {
  const { id, method, params = {} } = msg;
  if (id === undefined) return; // notification
  try {
    if (!KEY && method.startsWith("tools/")) throw new Error("Set CARBON_LEDGER_API_KEY (make a key on the Carbon Ledger API page).");
    switch (method) {
      case "initialize":
        return send({
          jsonrpc: "2.0", id,
          result: {
            protocolVersion: params.protocolVersion || "2025-06-18",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "carbon-ledger-local", version: "1.0.0" },
            instructions: "Use estimate_embodied_carbon with a local path or a public link to a PDF drawing set.",
          },
        });
      case "ping":
        return send({ jsonrpc: "2.0", id, result: {} });
      case "tools/list": {
        const { tools } = await remote("tools/list", {});
        for (const t of tools) {
          if (t.name !== "estimate_embodied_carbon") continue;
          t.description = t.description.replace("The PDF must be at a public https link.", "Give a path to a PDF on this computer, or a public https link.");
          t.inputSchema.properties = { path: { type: "string", description: "Path to the PDF drawing set on this computer." }, ...t.inputSchema.properties };
          t.inputSchema.required = [];
        }
        return send({ jsonrpc: "2.0", id, result: { tools } });
      }
      case "tools/call": {
        const args = params.arguments || {};
        if (params.name === "estimate_embodied_carbon" && args.path) {
          return send({ jsonrpc: "2.0", id, result: await uploadEstimate(args.path, args) });
        }
        return send({ jsonrpc: "2.0", id, result: await remote("tools/call", params) });
      }
      default:
        return send({ jsonrpc: "2.0", id, error: { code: -32601, message: `method ${method} not found` } });
    }
  } catch (e) {
    if (method === "tools/call") return send({ jsonrpc: "2.0", id, result: text(String(e.message || e), true) });
    send({ jsonrpc: "2.0", id, error: { code: -32603, message: String(e.message || e) } });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
  }
  handle(msg).catch((e) => log("carbon-ledger:", e));
});
