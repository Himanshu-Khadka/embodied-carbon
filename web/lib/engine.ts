// Talks to the Python takeoff engine (src/embodied_carbon/web.py).
// Only this server calls it; the browser never sees its address.

const TIMEOUT_MS = 5 * 60 * 1000; // a new set takes ~20 s; big sets longer

export function engineUrl(): string {
  return (process.env.ENGINE_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");
}

export function fail(status: number, detail: string): Response {
  return Response.json({ detail }, { status });
}

/** Forward a request to the engine and pass its answer straight back. */
export async function engine(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    const headers = new Headers(init.headers);
    if (process.env.ENGINE_TOKEN) headers.set("X-Engine-Token", process.env.ENGINE_TOKEN);
    res = await fetch(engineUrl() + path, {
      ...init,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const why = e instanceof Error && e.name === "TimeoutError" ? "took too long" : "is not reachable";
    return fail(502, `The takeoff engine ${why}. Start it with: uv run uvicorn embodied_carbon.web:app`);
  }
  return new Response(res.body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
  });
}
