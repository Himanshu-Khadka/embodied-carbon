import { describe, expect, it } from "vitest";
import { hash, verify, weakPassword } from "@/lib/password";
import { hashPassword } from "@/lib/auth";

describe("passwords", () => {
  it("hashes with a fresh salt and verifies", async () => {
    const a = await hash("cross laminated 1", 12);
    const b = await hash("cross laminated 1", 12);
    expect(a).not.toBe(b);
    expect((await verify("cross laminated 1", a)).ok).toBe(true);
    expect((await verify("cross laminated 2", a)).ok).toBe(false);
  });

  it("flags hashes made with lower cost as stale", async () => {
    expect(await verify("x".repeat(12), await hash("x".repeat(12), 12))).toEqual({ ok: true, stale: true });
  });

  it("still reads the old env-login format", async () => {
    expect(await verify("pw-from-env", hashPassword("pw-from-env"))).toEqual({ ok: true, stale: true });
  });

  it("rejects malformed hashes without throwing", async () => {
    expect((await verify("x", "garbage")).ok).toBe(false);
    expect((await verify("x", "scrypt2.40.8.1.aa.bb")).ok).toBe(false);
  });

  it("asks for length, not symbols", () => {
    expect(weakPassword("short")).toMatch(/10/);
    expect(weakPassword("password123")).toMatch(/common/);
    expect(weakPassword("aaaaaaaaaaaa")).toBeTruthy();
    expect(weakPassword("ana.lee.rocks.2026", "ana.lee@x.io")).toMatch(/email/);
    expect(weakPassword("four plain words here")).toBeNull();
  });
});
