import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { userById } from "@/lib/accounts";
import { authMode } from "@/lib/session";

// API keys for the public API (/api/v1/*, /api/mcp).
//
// There is no database yet, so a key is signed instead of stored:
//   cl_<body>.<signature>   body = base64url {"u": user, "id": key id, "iat": issued at}
// The site checks the signature with API_KEY_SECRET (falls back to AUTH_SECRET).
// To revoke one key, add its id to API_KEYS_REVOKED (comma separated) and redeploy.
// Removing the user from AUTH_USERS, or changing the secret, revokes all their keys.
// When accounts move to a database, keys move with them; the key format can stay.

const PREFIX = "cl_";

export interface ApiCaller {
  user: string;
  keyId: string;
}

function secret(): string | null {
  const s = process.env.API_KEY_SECRET || process.env.AUTH_SECRET || "";
  return s.length >= 16 ? s : null;
}

/** The API needs a signing secret; without one it is switched off. */
export function apiEnabled(): boolean {
  return secret() !== null;
}

const sign = (body: string, s: string) => createHmac("sha256", s).update(`apikey:${body}`).digest("base64url");

function revoked(): Set<string> {
  return new Set((process.env.API_KEYS_REVOKED ?? "").split(",").map((x) => x.trim()).filter(Boolean));
}

async function userExists(user: string): Promise<boolean> {
  switch (authMode()) {
    case "open":
      return true; // no sign-in (local dev): keys belong to "local"
    case "env":
      return (process.env.AUTH_USERS ?? "").split(",").some((e) => e.slice(0, e.indexOf(":")).trim().toLowerCase() === user);
    case "accounts":
      return !!(await userById(user)); // deleting the account kills its keys
    default:
      return false;
  }
}

/** A new key for a signed-in user. Shown once; the site keeps no copy. */
export function makeKey(user: string, now = Date.now()): { key: string; id: string } {
  const s = secret();
  if (!s) throw new Error("set API_KEY_SECRET (16+ characters) to turn the API on");
  const id = randomBytes(6).toString("hex");
  const body = Buffer.from(JSON.stringify({ u: user, id, iat: Math.floor(now / 1000) })).toString("base64url");
  return { key: `${PREFIX}${body}.${sign(body, s)}`, id };
}

/** Who a key belongs to, or null if it is not ours, tampered, revoked, or its user is gone. */
export async function readKey(key: string | null | undefined): Promise<ApiCaller | null> {
  const s = secret();
  if (!s || !key?.startsWith(PREFIX)) return null;
  const [body, mac] = key.slice(PREFIX.length).split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(sign(body, s));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { u, id } = JSON.parse(Buffer.from(body, "base64url").toString());
    if (typeof u !== "string" || typeof id !== "string") return null;
    if (revoked().has(id) || !(await userExists(u))) return null;
    return { user: u, keyId: id };
  } catch {
    return null;
  }
}

/** The key from "Authorization: Bearer cl_..." or "X-API-Key: cl_...". */
export function keyFrom(req: Request): string | null {
  const auth = req.headers.get("authorization") ?? "";
  const m = auth.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : req.headers.get("x-api-key");
}
