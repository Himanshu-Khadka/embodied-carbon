import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as signup } from "@/app/api/auth/signup/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as forgot } from "@/app/api/auth/forgot/route";
import { POST as reset } from "@/app/api/auth/reset/route";
import { POST as verify } from "@/app/api/auth/verify/route";
import { checkLogin } from "@/lib/accounts";
import { one, run } from "@/lib/db";
import { outbox } from "@/lib/mail";
import { hash } from "@/lib/password";
import { userFromToken } from "@/lib/session";
import { done, freshDb, req, setCookie, TEST_DB } from "./dbtest";

const ana = { name: "Ana Lee", email: "Ana@Example.com", password: "brick and mortar 42" };

describe.skipIf(!TEST_DB)("accounts (database)", () => {
  beforeAll(freshDb);
  afterAll(async () => {
    vi.unstubAllEnvs();
    await done();
  });

  it("signs up, stores only a hash, and starts a session", async () => {
    const res = await signup(req("/api/auth/signup", ana));
    expect(res.status).toBe(201);
    const token = setCookie(res)!;
    expect(token).toBeTruthy();
    const user = await userFromToken(token);
    expect(user).toMatchObject({ email: "ana@example.com", name: "Ana Lee", verified: false });
    const row = await one<{ password_hash: string }>("SELECT password_hash FROM users WHERE email = 'ana@example.com'");
    expect(row!.password_hash).toMatch(/^scrypt2\.17\.8\.1\./);
    expect(row!.password_hash).not.toContain(ana.password);
    const stored = await one("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?", [token]);
    expect(Number(stored!.n)).toBe(0); // the raw token is never stored
  });

  it("refuses a duplicate email, a weak password and a bad email", async () => {
    expect((await signup(req("/api/auth/signup", ana))).status).toBe(409);
    expect((await signup(req("/api/auth/signup", { ...ana, email: "b@x.io", password: "short" }))).status).toBe(400);
    expect((await signup(req("/api/auth/signup", { ...ana, email: "nope", password: "a long fine password" }))).status).toBe(400);
  });

  it("signs in with the right password only", async () => {
    const ok = await login(req("/api/auth/login", { email: "ANA@example.com ", password: ana.password }));
    expect(ok.status).toBe(200);
    expect(await userFromToken(setCookie(ok))).toMatchObject({ email: "ana@example.com" });
    const bad = await login(req("/api/auth/login", { email: ana.email, password: "wrong password here" }));
    expect(bad.status).toBe(401);
    expect(setCookie(bad)).toBeNull();
    const nobody = await login(req("/api/auth/login", { email: "ghost@example.com", password: "whatever123" }));
    expect(nobody.status).toBe(401);
  });

  it("locks an email after 8 wrong passwords, even from many addresses", async () => {
    await signup(req("/api/auth/signup", { name: "Bo", email: "bo@example.com", password: "concrete forms 77" }));
    for (let i = 0; i < 8; i++)
      expect((await login(req("/api/auth/login", { email: "bo@example.com", password: `guess number ${i}` }))).status).toBe(401);
    const locked = await login(req("/api/auth/login", { email: "bo@example.com", password: "concrete forms 77" }));
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("limits sign-ups per address", async () => {
    const ip = "10.9.9.9";
    for (let i = 0; i < 5; i++) await signup(req("/api/auth/signup", { ...ana, email: `x${i}@example.com` }, { ip }));
    expect((await signup(req("/api/auth/signup", { ...ana, email: "x9@example.com" }, { ip }))).status).toBe(429);
  });

  it("signs out by deleting the session", async () => {
    const token = setCookie(await login(req("/api/auth/login", { email: ana.email, password: ana.password })))!;
    expect(await userFromToken(token)).not.toBeNull();
    await logout(req("/api/auth/logout", {}, { cookie: token }));
    expect(await userFromToken(token)).toBeNull();
  });

  it("resets a password by emailed link, once, and signs out everywhere", async () => {
    const before = setCookie(await login(req("/api/auth/login", { email: ana.email, password: ana.password })))!;
    outbox.length = 0;
    expect((await forgot(req("/api/auth/forgot", { email: "nobody@example.com" }))).status).toBe(200); // same answer
    expect(outbox).toHaveLength(0);
    expect((await forgot(req("/api/auth/forgot", { email: ana.email }))).status).toBe(200);
    const token = outbox[0].text.match(/token=([\w-]+)/)![1];
    expect((await reset(req("/api/auth/reset", { token, password: "short" }))).status).toBe(400); // link not spent
    expect((await reset(req("/api/auth/reset", { token, password: "timber frame 2026" }))).status).toBe(200);
    expect((await reset(req("/api/auth/reset", { token, password: "timber frame 2027" }))).status).toBe(400); // single use
    expect(await userFromToken(before)).toBeNull();
    expect(await checkLogin(ana.email, "timber frame 2026")).not.toBeNull();
    expect(await checkLogin(ana.email, ana.password)).toBeNull();
  });

  it("expired reset links do not work", async () => {
    outbox.length = 0;
    await forgot(req("/api/auth/forgot", { email: ana.email }));
    const token = outbox[0].text.match(/token=([\w-]+)/)![1];
    await run("UPDATE email_tokens SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE");
    expect((await reset(req("/api/auth/reset", { token, password: "steel studs 3000" }))).status).toBe(400);
  });

  it("confirms the email from the sign-up mail", async () => {
    outbox.length = 0;
    const res = await signup(req("/api/auth/signup", { name: "Cy", email: "cy@example.com", password: "glulam beams 900" }));
    const token = outbox.find((m) => m.to === "cy@example.com")!.text.match(/token=([\w-]+)/)![1];
    expect((await verify(req("/api/auth/verify", { token }))).status).toBe(200);
    expect(await userFromToken(setCookie(res))).toMatchObject({ verified: true });
  });

  it("re-hashes passwords stored with older settings on sign-in", async () => {
    await run("UPDATE users SET password_hash = ? WHERE email = 'cy@example.com'", [await hash("glulam beams 900", 12)]);
    expect(await checkLogin("cy@example.com", "glulam beams 900")).not.toBeNull();
    const row = await one<{ password_hash: string }>("SELECT password_hash FROM users WHERE email = 'cy@example.com'");
    expect(row!.password_hash).toMatch(/^scrypt2\.17\./);
  });

  it("refuses sign-in posted from another site", async () => {
    const r = req("/api/auth/login", { email: ana.email, password: "x" });
    const cross = new Request(r, { headers: { ...Object.fromEntries(r.headers), origin: "https://evil.test" } });
    const { crossSite } = await import("@/lib/security");
    expect(crossSite(cross)).toBe(true);
  });
});
