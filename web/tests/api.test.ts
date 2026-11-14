import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as sample } from "@/app/api/samples/[name]/route";
import { GET as samples } from "@/app/api/samples/route";
import { POST as analyze } from "@/app/api/analyze/route";

const params = (name: string) => ({ params: Promise.resolve({ name }) });

function upload(name: string, bytes: string, query = "") {
  const body = new FormData();
  body.append("file", new File([bytes], name));
  return new Request(`http://app/api/analyze${query}`, { method: "POST", body, headers: { origin: "http://app", host: "app" } });
}

function engineReturns(status: number, json: unknown) {
  const spy = vi.fn(async (..._args: unknown[]) => Response.json(json, { status }));
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("api", () => {
  it("passes the sample list through from the engine", async () => {
    vi.stubEnv("ENGINE_URL", "http://engine:8000/");
    const spy = engineReturns(200, ["AB_ADU_01"]);
    const res = await samples();
    expect(await res.json()).toEqual(["AB_ADU_01"]);
    expect(spy.mock.calls[0][0] as string).toBe("http://engine:8000/api/samples");
  });

  it("sends the engine token when one is set", async () => {
    vi.stubEnv("ENGINE_TOKEN", "s3cret");
    const spy = engineReturns(200, []);
    await samples();
    const init = spy.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("X-Engine-Token")).toBe("s3cret");
  });

  it("refuses odd sample names without asking the engine", async () => {
    const spy = engineReturns(200, {});
    const res = await sample(new Request("http://app"), params("../../etc"));
    expect(res.status).toBe(404);
    expect(spy).not.toHaveBeenCalled();
  });

  it("passes engine errors back with their reason", async () => {
    engineReturns(422, { detail: "could not read this drawing set: X" });
    const res = await sample(new Request("http://app"), params("AB_ADU_01"));
    expect(res.status).toBe(422);
    expect((await res.json()).detail).toContain("could not read");
  });

  it("says so when the engine is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    const res = await samples();
    expect(res.status).toBe(502);
    expect((await res.json()).detail).toContain("not reachable");
  });

  it("refuses uploads posted from another site", async () => {
    const body = new FormData();
    body.append("file", new File(["%PDF-1.7"], "x.pdf"));
    const req = new Request("http://app/api/analyze", { method: "POST", body, headers: { origin: "https://evil.test", host: "app" } });
    expect((await analyze(req)).status).toBe(403);
  });

  it("only takes PDFs", async () => {
    const spy = engineReturns(200, {});
    expect((await analyze(upload("x.txt", "hi"))).status).toBe(400);
    const bad = await analyze(upload("x.pdf", "not a pdf"));
    expect(bad.status).toBe(422);
    expect((await bad.json()).detail).toContain("could not read");
    expect(spy).not.toHaveBeenCalled();
  });

  it("sends a real PDF to the engine", async () => {
    const spy = engineReturns(200, { total_kg: 1 });
    const res = await analyze(upload("set.pdf", "%PDF-1.7 ..."));
    expect(res.status).toBe(200);
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/takeoff$/); // one mode: the engine picks rules + AI for gaps
    expect((init.body as FormData).get("file")).toBeInstanceOf(File);
  });

  it("passes a forced engine through, and only known ones", async () => {
    const spy = engineReturns(200, { total_kg: 1 });
    await analyze(upload("set.pdf", "%PDF-1.7 ...", "?engine=api"));
    await analyze(upload("set.pdf", "%PDF-1.7 ...", "?engine=rm%20-rf"));
    const urls = spy.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toMatch(/engine=api$/);
    expect(urls[1]).toMatch(/\/api\/takeoff$/);
  });
});
