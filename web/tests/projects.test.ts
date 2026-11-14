import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { done, freshDb, req, setCookie, TEST_DB } from "./dbtest";

let token = "";
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "cl_session" && token ? { name, value: token } : undefined) }),
}));

const { POST: signup } = await import("@/app/api/auth/signup/route");
const { POST: analyze } = await import("@/app/api/analyze/route");
const { GET: list } = await import("@/app/api/projects/route");
const one = await import("@/app/api/projects/[id]/route");
const { saveProject } = await import("@/lib/projects");
const { userFromToken } = await import("@/lib/session");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const report = { name: "ADU 01", total_kg: 19630, version: 21, boq: [{ item: "slab", kgco2e: 5945 }] };

function upload(cookie: string) {
  const body = new FormData();
  body.append("file", new File(["%PDF-1.7 test"], "ADU 01.pdf"));
  return new Request("http://app/api/analyze", {
    method: "POST",
    body,
    headers: { origin: "http://app", host: "app", cookie: `cl_session=${cookie}` },
  });
}

describe.skipIf(!TEST_DB)("saved projects (database)", () => {
  let ana = "";
  let bo = "";
  beforeAll(async () => {
    await freshDb();
    ana = setCookie(await signup(req("/api/auth/signup", { name: "Ana", email: "ana@example.com", password: "sill plates 2x6 ok" })))!;
    bo = setCookie(await signup(req("/api/auth/signup", { name: "Bo", email: "bo@example.com", password: "sill plates 2x8 ok" })))!;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await done();
  });

  it("keeps every report a user gets, and opens it again", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(report)));
    const res = await analyze(upload(ana));
    const data = await res.json();
    expect(data.total_kg).toBe(19630);
    expect(data.project_id).toMatch(/^\d+$/);
    vi.unstubAllGlobals();

    token = ana;
    const listed = (await (await list()).json()).projects;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: "ADU 01", total_kg: 19630 });
    const opened = await (await one.GET(req("/x"), ctx(data.project_id))).json();
    expect(opened.boq).toEqual(report.boq);
  });

  it("never shows one user's project to another", async () => {
    token = ana;
    const id = (await (await list()).json()).projects[0].id;
    token = bo;
    expect((await (await list()).json()).projects).toHaveLength(0);
    expect((await one.GET(req("/x"), ctx(id))).status).toBe(404);
    expect((await one.DELETE(req("/x", {}, { method: "DELETE" }), ctx(id))).status).toBe(404);
    expect((await one.PATCH(req("/x", { name: "mine now" }, { method: "PATCH" }), ctx(id))).status).toBe(404);
  });

  it("renames and deletes", async () => {
    token = ana;
    const id = (await (await list()).json()).projects[0].id;
    expect((await one.PATCH(req("/x", { name: "Laneway house" }, { method: "PATCH" }), ctx(id))).status).toBe(200);
    expect((await (await list()).json()).projects[0].name).toBe("Laneway house");
    expect((await one.DELETE(req("/x", {}, { method: "DELETE" }), ctx(id))).status).toBe(200);
    expect((await (await list()).json()).projects).toHaveLength(0);
  });

  it("keeps at most the plan's limit, dropping the oldest", async () => {
    const user = (await userFromToken(bo))!;
    for (let i = 0; i < 102; i++) await saveProject(user, { ...report, name: `set ${i}` });
    token = bo;
    const names = (await (await list()).json()).projects.map((p: { name: string }) => p.name);
    expect(names).toHaveLength(100);
    expect(names).not.toContain("set 0");
    expect(names).toContain("set 101");
  });

  it("still returns the result if the engine answer is an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ detail: "could not read" }, { status: 422 })));
    expect((await analyze(upload(ana))).status).toBe(422);
    vi.unstubAllGlobals();
  });
});
