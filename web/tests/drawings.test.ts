import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { done, freshDb, req, setCookie, TEST_DB } from "./dbtest";

let token = "";
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "cl_session" && token ? { name, value: token } : undefined) }),
}));

const { POST: signup } = await import("@/app/api/auth/signup/route");
const { POST: analyze } = await import("@/app/api/analyze/route");
const { GET: source } = await import("@/app/api/source/[kind]/[key]/[...rest]/route");
const { GET: sample } = await import("@/app/api/samples/[name]/route");
const project = await import("@/app/api/projects/[id]/route");
const account = await import("@/app/api/account/route");
const { saveProject } = await import("@/lib/projects");
const { sweepDrawings } = await import("@/lib/drawings");
const { GET: list } = await import("@/app/api/projects/route");
const { userFromToken } = await import("@/lib/session");

const SHA = "a".repeat(64);
const OTHER = "b".repeat(64);
const report = (file_sha = SHA) => ({ name: "ADU 01", total_kg: 19630, version: 23, boq: [], file_sha });
const at = (kind: string, key: string, rest: string) => ({ params: Promise.resolve({ kind, key, rest: rest.split("/") }) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function upload(cookie: string, signal?: AbortSignal) {
  const body = new FormData();
  body.append("file", new File(["%PDF-1.7 test"], "ADU 01.pdf"));
  return new Request("http://app/api/analyze", {
    method: "POST",
    body,
    signal,
    headers: { origin: "http://app", host: "app", cookie: `cl_session=${cookie}` },
  });
}

/** A fake engine; every call is recorded as "METHOD /path". */
function engine(answer: (call: string) => Response = () => Response.json(report())) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = `${init?.method ?? "GET"} ${new URL(url).pathname}${new URL(url).search}`;
      calls.push(call);
      return answer(call);
    }),
  );
  return calls;
}

async function read(cookie: string, sha = SHA): Promise<string> {
  engine(() => Response.json(report(sha)));
  const data = await (await analyze(upload(cookie))).json();
  vi.unstubAllGlobals();
  return data.project_id;
}

afterEach(() => vi.unstubAllGlobals());

describe("sample drawings", () => {
  it("links a sample report to its drawing set", async () => {
    engine(() => Response.json({ name: "AB_ADU_01", total_kg: 1 }));
    const data = await (await sample(req("/x"), { params: Promise.resolve({ name: "AB_ADU_01" }) })).json();
    expect(data.drawing).toBe("/api/source/sample/AB_ADU_01");
  });

  it("opens a page of a sample set", async () => {
    const calls = engine(() => new Response("png", { headers: { "content-type": "image/png" } }));
    const res = await source(req("/x"), at("sample", "AB_ADU_01", "page/12"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(calls).toEqual(["GET /api/samples/AB_ADU_01/page/12"]);
  });

  it("finds a row's words on a page of a sample set", async () => {
    const calls = engine(() => Response.json({ boxes: [[0.1, 0.2, 0.3, 0.25]] }));
    const res = await source(req("/x?q=CLADDING%20PLACE%20HOLDER&tag=W2&other=1"), at("sample", "AB_ADU_01", "find/3"));
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ boxes: [[0.1, 0.2, 0.3, 0.25]] });
    expect(calls).toEqual(["GET /api/samples/AB_ADU_01/find/3?q=CLADDING+PLACE+HOLDER&tag=W2"]);
  });

  it("asks the engine for nothing but a PDF or a page", async () => {
    const calls = engine();
    for (const rest of ["page/0", "page/x", "page/1/2", "etc/passwd", "pdf/x", "find/0", "find/1/2"])
      expect((await source(req("/x"), at("sample", "AB_ADU_01", rest))).status).toBe(404);
    expect((await source(req("/x"), at("sample", "../x", "pdf"))).status).toBe(404);
    expect((await source(req("/x"), at("other", "AB_ADU_01", "pdf"))).status).toBe(404);
    expect(calls).toEqual([]);
  });
});

describe.skipIf(!TEST_DB)("kept drawings (database)", () => {
  let ana = "";
  let bo = "";
  beforeAll(async () => {
    await freshDb();
    ana = setCookie(await signup(req("/api/auth/signup", { name: "Ana", email: "ana@example.com", password: "sill plates 2x6 ok" })))!;
    bo = setCookie(await signup(req("/api/auth/signup", { name: "Bo", email: "bo@example.com", password: "sill plates 2x8 ok" })))!;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await done();
  });

  it("asks the engine to keep the PDF and links the report to it", async () => {
    const calls = engine();
    const data = await (await analyze(upload(ana))).json();
    expect(calls).toEqual(["POST /api/takeoff?keep=1", "GET /api/drawings"]);
    expect(data.drawing).toBe(`/api/source/project/${data.project_id}`);
    vi.unstubAllGlobals();

    token = ana;
    const opened = await (await project.GET(req("/x"), ctx(data.project_id))).json();
    expect(opened.drawing).toBe(`/api/source/project/${data.project_id}`);
  });

  it("opens the PDF and its pages for the owner only", async () => {
    const id = await read(ana);
    const calls = engine(() => new Response("%PDF-1.7", { headers: { "content-type": "application/pdf" } }));
    token = ana;
    const pdf = await source(req("/x"), at("project", id, "pdf"));
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await source(req("/x"), at("project", id, "page/3"))).status).toBe(200);
    expect(calls).toEqual([`GET /api/drawings/${SHA}/pdf`, `GET /api/drawings/${SHA}/page/3`]);

    token = bo;
    expect((await source(req("/x"), at("project", id, "pdf"))).status).toBe(404);
    expect(calls).toHaveLength(2);
  });

  it("deletes the PDF with its project, unless another project uses it", async () => {
    await freshDb();
    ana = setCookie(await signup(req("/api/auth/signup", { name: "Ana", email: "ana@example.com", password: "sill plates 2x6 ok" })))!;
    token = ana;
    const first = await read(ana);
    const second = await read(ana);
    const calls = engine(() => Response.json({ ok: true }));
    expect((await project.DELETE(req("/x", {}, { method: "DELETE" }), ctx(first))).status).toBe(200);
    expect(calls).toEqual([]); // the second project still points at it
    expect((await project.DELETE(req("/x", {}, { method: "DELETE" }), ctx(second))).status).toBe(200);
    expect(calls).toEqual([`DELETE /api/drawings/${SHA}`]);
  });

  it("keeps the project when the engine could not delete the PDF", async () => {
    token = ana;
    const id = await read(ana);
    engine(() => Response.json({ detail: "down" }, { status: 500 }));
    expect((await project.DELETE(req("/x", {}, { method: "DELETE" }), ctx(id))).status).toBe(502);
    vi.unstubAllGlobals();
    expect((await project.GET(req("/x"), ctx(id))).status).toBe(200);
  });

  it("deletes PDFs of projects that fall off the plan's limit", async () => {
    await freshDb();
    bo = setCookie(await signup(req("/api/auth/signup", { name: "Bo", email: "bo@example.com", password: "sill plates 2x8 ok" })))!;
    const user = (await userFromToken(bo))!;
    await saveProject(user, report(OTHER)); // the oldest
    const calls = engine(() => Response.json({ ok: true }));
    for (let i = 0; i < 100; i++) await saveProject(user, report(SHA));
    expect(calls).toEqual([`DELETE /api/drawings/${OTHER}`]);
  });

  it("does not save a read the user cancelled, and drops its PDF", async () => {
    await freshDb();
    ana = setCookie(await signup(req("/api/auth/signup", { name: "Ana", email: "ana@example.com", password: "sill plates 2x6 ok" })))!;
    token = ana;
    const gone = new AbortController();
    const calls = engine((call) => {
      if (call.startsWith("POST /api/takeoff")) gone.abort(); // the reader pressed Cancel while the engine worked
      return Response.json(call === "GET /api/drawings" ? [] : report());
    });
    await analyze(upload(ana, gone.signal));
    expect(calls).toContain(`DELETE /api/drawings/${SHA}`);
    vi.unstubAllGlobals();
    expect((await (await list()).json()).projects).toHaveLength(0);
  });

  it("sweeps PDFs no project points at, once they have settled", async () => {
    await freshDb();
    ana = setCookie(await signup(req("/api/auth/signup", { name: "Ana", email: "ana@example.com", password: "sill plates 2x6 ok" })))!;
    await read(ana, SHA); // SHA is in use
    const young = "c".repeat(64); // an upload still in flight: on disk before its project row exists
    const calls = engine((call) =>
      Response.json(call === "GET /api/drawings" ? [{ sha: SHA, age_s: 7200 }, { sha: OTHER, age_s: 7200 }, { sha: young, age_s: 10 }] : { ok: true }),
    );
    await sweepDrawings();
    expect(calls).toEqual(["GET /api/drawings", `DELETE /api/drawings/${OTHER}`]);
  });

  it("leaves everything alone when the engine's list cannot be read", async () => {
    const calls = engine(() => Response.json({ detail: "down" }, { status: 502 }));
    await sweepDrawings();
    expect(calls).toEqual(["GET /api/drawings"]);
  });

  it("deletes a user's PDFs with the account", async () => {
    await freshDb();
    ana = setCookie(await signup(req("/api/auth/signup", { name: "Ana", email: "ana@example.com", password: "sill plates 2x6 ok" })))!;
    token = ana;
    await read(ana);
    const calls = engine(() => Response.json({ ok: true }));
    const res = await account.DELETE(req("/api/account", { password: "sill plates 2x6 ok" }, { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect(calls).toEqual([`DELETE /api/drawings/${SHA}`]);
  });
});
