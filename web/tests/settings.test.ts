import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { done, freshDb, req, setCookie, TEST_DB } from "./dbtest";

// Route handlers read the session through next/headers; give them this test's cookie.
let token = "";
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "cl_session" && token ? { name, value: token } : undefined) }),
}));

const { POST: signup } = await import("@/app/api/auth/signup/route");
const { POST: login } = await import("@/app/api/auth/login/route");
const account = await import("@/app/api/account/route");
const { POST: changePassword } = await import("@/app/api/account/password/route");
const prefs = await import("@/app/api/account/prefs/route");
const keys = await import("@/app/api/keys/route");
const { DELETE: revoke } = await import("@/app/api/keys/[id]/route");
const { GET: me } = await import("@/app/api/v1/me/route");
const { one } = await import("@/lib/db");
const { userFromToken } = await import("@/lib/session");

const pw = "rafters and joists 9";
const bearer = (k: string) => new Request("http://app/api/v1/me", { headers: { authorization: `Bearer ${k}` } });

describe.skipIf(!TEST_DB)("settings (database)", () => {
  beforeAll(async () => {
    await freshDb();
    token = setCookie(await signup(req("/api/auth/signup", { name: "Dee", email: "dee@example.com", password: pw })))!;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await done();
  });

  it("shows and edits the profile", async () => {
    expect(await (await account.GET()).json()).toMatchObject({ user: { name: "Dee", email: "dee@example.com" }, prefs: {} });
    const res = await account.PATCH(req("/api/account", { name: "Dee Ray" }, { method: "PATCH" }));
    expect((await res.json()).user.name).toBe("Dee Ray");
  });

  it("needs the password to change the email, then asks to confirm it again", async () => {
    expect((await account.PATCH(req("/api/account", { email: "new@example.com" }, { method: "PATCH" }))).status).toBe(403);
    const ok = await account.PATCH(req("/api/account", { email: "new@example.com", password: pw }, { method: "PATCH" }));
    expect((await ok.json()).user).toMatchObject({ email: "new@example.com", verified: false });
  });

  it("saves report defaults and refuses unknown ones", async () => {
    const res = await prefs.PUT(req("/api/account/prefs", { jurisdiction: "Alberta", pile_length_m: 7.5 }, { method: "PUT" }));
    expect(res.status).toBe(200);
    expect(await (await prefs.GET()).json()).toEqual({ prefs: { jurisdiction: "Alberta", pile_length_m: 7.5 } });
    expect((await prefs.PUT(req("/api/account/prefs", { build: { roofing: "gold_leaf" } }, { method: "PUT" }))).status).toBe(400);
    expect((await prefs.PUT(req("/api/account/prefs", { limits: [{ place: "Bavaria", scope: "A1-A3", limit: 0 }] }, { method: "PUT" }))).status).toBe(400);
    const own = { jurisdiction: "Bavaria", build: { roofing: "asphalt_shingles" }, limits: [{ place: "Bavaria", scope: "A1-A3", limit: 180 }] };
    expect((await prefs.PUT(req("/api/account/prefs", own, { method: "PUT" }))).status).toBe(200);
    expect(await (await prefs.GET()).json()).toEqual({ prefs: own });
    expect((await prefs.PUT(req("/api/account/prefs", { pile_length_m: 500 }, { method: "PUT" }))).status).toBe(400);
    expect((await prefs.PUT(req("/api/account/prefs", { admin: true }, { method: "PUT" }))).status).toBe(400);
  });

  it("makes, lists, uses and revokes API keys; only the hash is stored", async () => {
    const made = await (await keys.POST(req("/api/keys", { name: "Excel" }))).json();
    expect(made.key).toMatch(/^cl_live_/);
    const row = await one<{ key_hash: string }>("SELECT key_hash FROM api_keys WHERE id = ?", [made.id]);
    expect(row!.key_hash).not.toContain(made.key);
    const listed = await (await keys.GET()).json();
    expect(listed.keys).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(made.key);
    expect((await me(bearer(made.key))).status).toBe(200);
    expect((await revoke(req("/api/keys/x", {}, { method: "DELETE" }), { params: Promise.resolve({ id: made.id }) })).status).toBe(200);
    expect((await me(bearer(made.key))).status).toBe(401);
  });

  it("changes the password, keeps this device and signs out the others", async () => {
    const other = setCookie(await login(req("/api/auth/login", { email: "new@example.com", password: pw })))!;
    expect((await changePassword(req("/api/account/password", { current: "nope nope nope", password: "new pass words 1" }))).status).toBe(403);
    const r = new Request(req("/api/account/password", { current: pw, password: "new pass words 1" }), {});
    const withCookie = new Request(r.url, { method: "POST", headers: { ...Object.fromEntries(r.headers), cookie: `cl_session=${token}` }, body: await r.text() });
    expect((await changePassword(withCookie)).status).toBe(200);
    expect(await userFromToken(token)).not.toBeNull();
    expect(await userFromToken(other)).toBeNull();
  });

  it("deletes the account with its keys and sessions", async () => {
    const made = await (await keys.POST(req("/api/keys", { name: "last" }))).json();
    expect((await account.DELETE(req("/api/account", { password: "wrong one here" }, { method: "DELETE" }))).status).toBe(403);
    expect((await account.DELETE(req("/api/account", { password: "new pass words 1" }, { method: "DELETE" }))).status).toBe(200);
    expect(await userFromToken(token)).toBeNull();
    expect((await me(bearer(made.key))).status).toBe(401);
    expect(Number((await one("SELECT COUNT(*) AS n FROM api_keys"))!.n)).toBe(0);
  });
});
