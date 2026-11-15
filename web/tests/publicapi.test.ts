import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword } from "@/lib/auth";
import { makeKey, readKey } from "@/lib/api/keys";
import { resetLimits, takeSlot } from "@/lib/api/limit";
import { fetchPdf, isPrivateAddress } from "@/lib/api/fetchpdf";
import { handleRpc } from "@/lib/api/mcp";
import { summarize } from "@/lib/api/summary";
import { POST as estimateRoute } from "@/app/api/v1/estimate/route";
import { GET as meRoute } from "@/app/api/v1/me/route";
import { POST as mcpRoute } from "@/app/api/mcp/route";
import type { Report } from "@/lib/types";

const REPORT = {
  version: 18, name: "set", module: "A1-A3", total_kg: 20000.4, floor_area_m2: 100, intensity: 200, assumed_share: 0.3312,
  range: { low_kg: 18000, high_kg: 23000, fixed_kg: 0, lines: [] },
  gaps: [{ lost: "roofing", reason: "no schedule" }], categories: { Walls: 12000.2, Roof: 8000.2 },
  boq: [
    { category: "Walls", assembly: "W1", item: "Studs", qty: 10, unit: "m3", material: "Lumber", kgco2e: 12000, status: "measured", pages: [3] },
    { category: "Roof", assembly: "R1", item: "Sheathing", qty: 5, unit: "m3", material: "OSB", kgco2e: 8000, status: "assumed" },
  ],
  swaps: [], notes: [], not_counted: ["finishes"], plans: [{ image: "data:image/png;base64,AAAA" }], sheets: [],
  pile_length_m: 6, area_source: "", engine: "rules",
} as unknown as Report;

function setup() {
  vi.stubEnv("AUTH_USERS", `ana:${hashPassword("pw")}`);
  vi.stubEnv("AUTH_SECRET", "a-test-secret-that-is-long");
}
const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

beforeEach(() => resetLimits());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("api keys", () => {
  it("reads back its own keys and rejects tampered, revoked and orphaned ones", async () => {
    setup();
    const { key, id } = makeKey("ana");
    expect(await readKey(key)).toEqual({ user: "ana", keyId: id });
    expect(await readKey(key.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).toBeNull();
    expect(await readKey("cl_nonsense")).toBeNull();
    vi.stubEnv("API_KEYS_REVOKED", `zzz, ${id}`);
    expect(await readKey(key)).toBeNull();
    vi.stubEnv("API_KEYS_REVOKED", "");
    vi.stubEnv("AUTH_USERS", `bob:${hashPassword("pw")}`);
    expect(await readKey(key)).toBeNull(); // user removed -> all their keys stop
  });

  it("a session cookie is not an API key (different signing context)", async () => {
    setup();
    const { key } = makeKey("ana");
    vi.stubEnv("API_KEY_SECRET", "another-secret-long-enough");
    expect(await readKey(key)).toBeNull(); // new secret revokes old keys
  });

  it("the API is off without a secret", async () => {
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("API_KEY_SECRET", "");
    const res = await meRoute(new Request("http://app/api/v1/me", { headers: bearer("cl_x.y") }));
    expect(res.status).toBe(503);
  });
});

describe("rate limit", () => {
  it("caps calls per key per hour", () => {
    vi.stubEnv("API_RATE_PER_HOUR", "2");
    expect(takeSlot("k", 0)).toBe(0);
    expect(takeSlot("k", 1000)).toBe(0);
    expect(takeSlot("k", 2000)).toBeGreaterThan(3000);
    expect(takeSlot("other", 2000)).toBe(0);
    expect(takeSlot("k", 3600_001)).toBe(0);
  });
});

describe("pdf links", () => {
  it("knows private addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "0.0.0.0"])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "187.127.147.250", "2606:4700::1111"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it("refuses http, private hosts and private redirects", async () => {
    await expect(fetchPdf("http://example.com/a.pdf")).rejects.toThrow(/https/);
    await expect(fetchPdf("https://127.0.0.1/a.pdf")).rejects.toThrow(/public/);
    await expect(fetchPdf("https://localhost/a.pdf")).rejects.toThrow(/public/);
    const hop = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://10.0.0.5/x.pdf" } }));
    await expect(fetchPdf("https://8.8.8.8/a.pdf", hop as unknown as typeof fetch)).rejects.toThrow(/public/);
  });

  it("downloads a public PDF", async () => {
    const ok = vi.fn(async () => new Response("%PDF-1.7 hi"));
    const f = await fetchPdf("https://8.8.8.8/sets/house%20a.pdf", ok as unknown as typeof fetch);
    expect(f.name).toBe("house a.pdf");
    expect(await f.text()).toBe("%PDF-1.7 hi");
  });
});

describe("summary", () => {
  it("keeps the headline numbers and drops plan pictures", () => {
    const s = summarize(REPORT);
    expect(s.total_kgco2e).toBe(20000);
    expect(s.kgco2e_per_m2).toBe(200);
    expect(s.assumed_share).toBe(0.33);
    expect(s.range_kgco2e).toEqual({ low: 18000, high: 23000 });
    expect(s.top_materials[0]).toEqual({ material: "Lumber", kgco2e: 12000, share: 0.6 });
    expect(s.gaps[0]).toEqual({ missing: "roofing", reason: "no schedule" });
    expect(JSON.stringify(s)).not.toContain("base64");
  });
});

describe("POST /api/v1/estimate", () => {
  function upload(key: string | null, bytes = "%PDF-1.7 ...", query = "") {
    const body = new FormData();
    body.append("file", new File([bytes], "set.pdf"));
    return new Request(`http://app/api/v1/estimate${query}`, { method: "POST", body, headers: key ? bearer(key) : {} });
  }

  it("needs a key", async () => {
    setup();
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    const res = await estimateRoute(upload(null));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
    expect(spy).not.toHaveBeenCalled();
  });

  it("runs an uploaded PDF and answers with the summary, or rows on request", async () => {
    setup();
    const { key } = makeKey("ana");
    const spy = vi.fn(async (..._a: unknown[]) => Response.json(REPORT));
    vi.stubGlobal("fetch", spy);
    const res = await estimateRoute(upload(key));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total_kgco2e).toBe(20000);
    expect(body.rows).toBeUndefined();
    expect(spy.mock.calls[0][0] as string).toMatch(/\/api\/takeoff$/);
    const rows = await (await estimateRoute(upload(key, undefined, "?detail=rows"))).json();
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows[0]).toMatchObject({ element: "Walls", status: "measured", pages: [3] });
  });

  it("passes pile sizes to the engine and lists pile types", async () => {
    setup();
    const { key } = makeKey("ana");
    const withPiles = { ...REPORT, piles: [{ id: "P1", label: "Pf 51-100 kN", count: 10, load_kN: 85, od_mm: 219.1, wall_mm: 8.18, length_m: 7.5, helices: 1, helix_mm: 356, helix_t_mm: 12.7, kg_each: 330.123, from: { od_mm: "drawings", wall_mm: "drawings", length_m: "entered" }, row: 1 }] };
    const spy = vi.fn(async (..._a: unknown[]) => Response.json(withPiles));
    vi.stubGlobal("fetch", spy);
    const req = new Request("http://app/api/v1/estimate", {
      method: "POST",
      headers: bearer(key),
      body: (() => { const f = new FormData(); f.append("file", new File(["%PDF-1.7"], "set.pdf")); f.append("piles", '{"all":{"length_m":7.5}}'); return f; })(),
    });
    const body = await (await estimateRoute(req)).json();
    expect(decodeURIComponent(spy.mock.calls[0][0] as string)).toContain('piles={"all":{"length_m":7.5}}');
    expect(body.screw_piles[0]).toMatchObject({ type: "P1", count: 10, pipe_mm: "219.1 x 8.18", length_m: 7.5, steel_kg_each: 330.12, kgco2e: 8000, assumed: ["helices", "helix"] });
  });

  it("checks the file is a PDF before calling the engine", async () => {
    setup();
    const { key } = makeKey("ana");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    const res = await estimateRoute(upload(key, "not a pdf"));
    expect(res.status).toBe(422);
    expect(spy).not.toHaveBeenCalled();
  });

  it("passes engine errors back", async () => {
    setup();
    const { key } = makeKey("ana");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ detail: "could not read this drawing set: X" }, { status: 422 })));
    const res = await estimateRoute(upload(key));
    expect(res.status).toBe(422);
    expect((await res.json()).detail).toContain("could not read");
  });

  it("stops at the hourly limit", async () => {
    setup();
    vi.stubEnv("API_RATE_PER_HOUR", "1");
    const { key } = makeKey("ana");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(REPORT)));
    expect((await estimateRoute(upload(key))).status).toBe(200);
    const res = await estimateRoute(upload(key));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });

  it("refuses a private pdf_url", async () => {
    setup();
    const { key } = makeKey("ana");
    const req = new Request("http://app/api/v1/estimate", {
      method: "POST",
      headers: { ...bearer(key), "content-type": "application/json" },
      body: JSON.stringify({ pdf_url: "https://169.254.169.254/latest" }),
    });
    const res = await estimateRoute(req);
    expect(res.status).toBe(400);
  });
});

describe("MCP", () => {
  const rpc = (method: string, params: Record<string, unknown> = {}, id: number | null = 1) => ({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params });

  it("introduces itself and lists its tools", async () => {
    const init = (await handleRpc(rpc("initialize", { protocolVersion: "2025-06-18" }))) as { result: { protocolVersion: string; capabilities: object } };
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.capabilities).toHaveProperty("tools");
    const list = (await handleRpc(rpc("tools/list"))) as { result: { tools: { name: string }[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual(["estimate_embodied_carbon", "explain_method"]);
    expect(await handleRpc(rpc("notifications/initialized", {}, null))).toBeNull();
    expect(((await handleRpc(rpc("nope"))) as { error: { code: number } }).error.code).toBe(-32601);
  });

  it("estimates from a link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(REPORT)));
    const getPdf = async () => new File(["%PDF-1.7"], "set.pdf");
    const out = (await handleRpc(rpc("tools/call", { name: "estimate_embodied_carbon", arguments: { pdf_url: "https://x/set.pdf" } }), getPdf)) as {
      result: { structuredContent: { total_kgco2e: number }; content: { text: string }[]; isError?: boolean };
    };
    expect(out.result.isError).toBeUndefined();
    expect(out.result.structuredContent.total_kgco2e).toBe(20000);
    expect(JSON.parse(out.result.content[0].text).total_kgco2e).toBe(20000);
  });

  it("reports tool failures as tool errors, not protocol errors", async () => {
    const out = (await handleRpc(rpc("tools/call", { name: "estimate_embodied_carbon", arguments: { pdf_url: "http://x/a.pdf" } }))) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(out.result.isError).toBe(true);
    expect(out.result.content[0].text).toContain("https");
  });

  it("the HTTP endpoint needs a key and answers JSON-RPC", async () => {
    setup();
    const send = (body: unknown, headers: Record<string, string> = {}) =>
      mcpRoute(new Request("http://app/api/mcp", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
    expect((await send(rpc("tools/list"))).status).toBe(401);
    const { key } = makeKey("ana");
    const res = await send(rpc("tools/list"), bearer(key));
    expect(res.status).toBe(200);
    expect((await res.json()).result.tools).toHaveLength(2);
    expect((await send(rpc("notifications/initialized", {}, null), bearer(key))).status).toBe(202);
  });
});
