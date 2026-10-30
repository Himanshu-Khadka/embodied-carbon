import { afterEach, describe, expect, it, vi } from "vitest";
import { authEnabled, hashPassword, login, makeSession, readSession } from "@/lib/auth";

describe("login gate", () => {
  afterEach(() => vi.unstubAllEnvs());

  function accounts() {
    vi.stubEnv("AUTH_USERS", `judge:${hashPassword("correct horse")},ana:${hashPassword("pw2")}`);
    vi.stubEnv("AUTH_SECRET", "a-test-secret-that-is-long");
  }

  it("is off until accounts are set", () => {
    vi.stubEnv("AUTH_USERS", "");
    expect(authEnabled()).toBe(false);
    accounts();
    expect(authEnabled()).toBe(true);
  });

  it("checks the password and ignores name case", () => {
    accounts();
    expect(login("Judge", "correct horse")).toBe("judge");
    expect(login("judge", "wrong")).toBeNull();
    expect(login("nobody", "correct horse")).toBeNull();
  });

  it("accepts its own session cookie and rejects tampered or expired ones", () => {
    accounts();
    const token = makeSession("judge");
    expect(readSession(token)).toBe("judge");
    expect(readSession(token.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).toBeNull();
    const [, mac] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ u: "ana", exp: 9e9 })).toString("base64url");
    expect(readSession(`${forged}.${mac}`)).toBeNull();
    expect(readSession(token, Date.now() + 8 * 24 * 3600 * 1000)).toBeNull();
  });

  it("drops sessions of removed accounts", () => {
    accounts();
    const token = makeSession("ana");
    vi.stubEnv("AUTH_USERS", `judge:${hashPassword("x")}`);
    expect(readSession(token)).toBeNull();
  });
});
