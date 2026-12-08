import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { engine, engineCa } from "@/lib/engine";

// A real HTTPS server with a self-signed certificate, as on the VPS.
let server: Server;
let pem = "";
let url = "";
let seen: Record<string, string | string[] | undefined> = {};
let got = "";

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "engine-tls-"));
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1",
    "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-subj", "/CN=carbon-engine",
    "-addext", "subjectAltName=IP:127.0.0.1",
  ], { stdio: "ignore" });
  pem = readFileSync(join(dir, "c.pem"), "utf8");
  server = createServer({ key: readFileSync(join(dir, "k.pem")), cert: pem }, (req, res) => {
    seen = req.headers;
    got = "";
    req.on("data", (c: Buffer) => (got += c.toString("latin1")));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  url = `https://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(() => server?.close());
afterEach(() => vi.unstubAllEnvs());

describe("encrypted engine link", () => {
  it("trusts the pinned certificate and sends the token", async () => {
    vi.stubEnv("ENGINE_URL", url);
    vi.stubEnv("ENGINE_CA", pem);
    vi.stubEnv("ENGINE_TOKEN", "t0ken-for-test");
    const res = await engine("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(seen["x-engine-token"]).toBe("t0ken-for-test");
    expect(seen["x-request-id"]).toBeTruthy();
  });

  it("accepts the certificate base64-encoded on one line", async () => {
    vi.stubEnv("ENGINE_URL", url);
    vi.stubEnv("ENGINE_CA", Buffer.from(pem).toString("base64"));
    expect((await engine("/api/health")).status).toBe(200);
  });

  it("sends a form upload over the pinned link", async () => {
    vi.stubEnv("ENGINE_URL", url);
    vi.stubEnv("ENGINE_CA", pem);
    const body = new FormData();
    body.append("file", new File(["%PDF-1.7 drawing"], "set.pdf"));
    expect((await engine("/api/takeoff", { method: "POST", body })).status).toBe(200);
    expect(String(seen["content-type"])).toMatch(/^multipart\/form-data; boundary=/);
    expect(got).toContain('filename="set.pdf"');
    expect(got).toContain("%PDF-1.7 drawing");
  });

  it("refuses an engine whose certificate is not the pinned one", async () => {
    vi.stubEnv("ENGINE_URL", url);
    vi.stubEnv("ENGINE_CA", "");
    expect((await engine("/api/health")).status).toBe(502);
  });

  it("rejects an ENGINE_CA that is not a certificate", () => {
    expect(() => engineCa("not a cert")).toThrow();
    expect(engineCa("")).toBeNull();
  });
});
