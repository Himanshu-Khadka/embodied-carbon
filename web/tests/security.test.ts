import { afterEach, describe, expect, it, vi } from "vitest";
import { crossSite, csp, staticHeaders } from "@/lib/security";
import { redact } from "@/lib/log";

const post = (headers: Record<string, string>) =>
  new Request("http://site.test/api/login", { method: "POST", headers: { host: "site.test", ...headers } });

describe("CSRF origin check", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("lets reads through", () => {
    expect(crossSite(new Request("http://site.test/", { headers: { origin: "https://evil.test" } }))).toBe(false);
  });

  it("allows posts from this site", () => {
    expect(crossSite(post({ origin: "https://site.test" }))).toBe(false);
    expect(crossSite(post({ "sec-fetch-site": "same-origin" }))).toBe(false);
  });

  it("allows the public host behind a proxy", () => {
    expect(crossSite(post({ origin: "https://carbon.example", "x-forwarded-host": "carbon.example" }))).toBe(false);
    vi.stubEnv("APP_URL", "https://carbon.example");
    expect(crossSite(post({ origin: "https://carbon.example" }))).toBe(false);
  });

  it("refuses posts from other sites or with no origin", () => {
    expect(crossSite(post({ origin: "https://evil.test" }))).toBe(true);
    expect(crossSite(post({ origin: "null" }))).toBe(true);
    expect(crossSite(post({}))).toBe(true);
  });
});

describe("headers", () => {
  it("CSP allows only this request's scripts and no framing", () => {
    const p = csp("abc", false);
    expect(p).toContain("'nonce-abc'");
    expect(p).toContain("frame-ancestors 'none'");
    expect(p).not.toContain("unsafe-eval");
  });

  it("sends HSTS only in production", () => {
    expect(staticHeaders(true).some((h) => h.key === "Strict-Transport-Security")).toBe(true);
    expect(staticHeaders(false).some((h) => h.key === "Strict-Transport-Security")).toBe(false);
  });
});

describe("log redaction", () => {
  it("hides secret-looking fields at any depth", () => {
    expect(redact({ user: "ana", password: "pw", nested: { apiKey: "cl_x", token: "t" } })).toEqual({
      user: "ana",
      password: "[redacted]",
      nested: { apiKey: "[redacted]", token: "[redacted]" },
    });
  });
});
