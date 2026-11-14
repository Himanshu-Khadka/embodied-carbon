// Talks to the Python engine (src/embodied_carbon/web.py).
// Only this server calls it; the browser never sees its address.
//
// ENGINE_URL    where the engine is. Use https:// on any host other than this machine.
// ENGINE_TOKEN  shared secret sent in X-Engine-Token; the engine refuses calls without it.
// ENGINE_CA     the engine's self-signed certificate (PEM, or the PEM base64-encoded on one line).
//               Only that certificate is trusted for the engine, so nobody in between can read
//               the drawings or the token, or pretend to be the engine.

import { randomUUID } from "node:crypto";
import { Agent } from "undici";
import { log } from "@/lib/log";

const TIMEOUT_MS = 5 * 60 * 1000; // a new set takes ~20 s; big sets longer

export function engineUrl(): string {
  return (process.env.ENGINE_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");
}

export function fail(status: number, detail: string): Response {
  return Response.json({ detail }, { status });
}

/** The pinned engine certificate from ENGINE_CA, as PEM; null when unset. */
export function engineCa(raw = process.env.ENGINE_CA): string | null {
  const v = raw?.trim();
  if (!v) return null;
  const pem = v.includes("-----BEGIN") ? v : Buffer.from(v, "base64").toString("utf8");
  if (!pem.includes("-----BEGIN CERTIFICATE-----")) throw new Error("ENGINE_CA is not a PEM certificate");
  return pem.replace(/\\n/g, "\n"); // hosts that store env on one line keep \n as two characters
}

let agent: { ca: string; dispatcher: Agent } | null = null;

function dispatcher(): Agent | undefined {
  const ca = engineCa();
  if (!ca) return undefined;
  if (agent?.ca !== ca)
    agent = {
      ca,
      dispatcher: new Agent({ connect: { ca }, headersTimeout: TIMEOUT_MS, bodyTimeout: TIMEOUT_MS }),
    };
  return agent.dispatcher;
}

let warned = false;
function warnIfPlain(url: string) {
  if (warned || !url.startsWith("http://")) return;
  const host = new URL(url).hostname;
  if (["127.0.0.1", "localhost", "::1", "engine"].includes(host)) return;
  warned = true;
  log.warn("engine link is plain HTTP; set ENGINE_URL=https://... and ENGINE_CA", { host });
}

/** Forward a request to the engine and pass its answer straight back. */
export async function engine(path: string, init: RequestInit = {}): Promise<Response> {
  const url = engineUrl() + path;
  const rid = randomUUID().slice(0, 12);
  const start = Date.now();
  warnIfPlain(url);
  let res: Response;
  try {
    const headers = new Headers(init.headers);
    if (process.env.ENGINE_TOKEN) headers.set("X-Engine-Token", process.env.ENGINE_TOKEN);
    headers.set("X-Request-Id", rid);
    res = await fetch(url, {
      ...init,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Node's fetch is undici; this pins the engine's own certificate for this call only
      ...({ dispatcher: dispatcher() } as object),
    });
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    log.error("engine call failed", { rid, path, ms: Date.now() - start, error: e, cause: (e as { cause?: unknown })?.cause });
    const why = timeout ? "took too long" : "is not reachable";
    return fail(502, `The carbon engine ${why}. Start it with: uv run python -m embodied_carbon.serve`);
  }
  log.info("engine call", { rid, path: path.split("?")[0], status: res.status, ms: Date.now() - start });
  return new Response(res.body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
  });
}
