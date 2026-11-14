import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { dbEnabled, one, q, run } from "@/lib/db";
import { userById } from "@/lib/accounts";
import { authMode, sha256 } from "@/lib/session";

// API keys for the public API (/api/v1/*, /api/mcp).
//
// With accounts (DATABASE_URL), keys are stored: cl_live_<random>, the database keeps its SHA-256,
// and each user lists, names and revokes their own keys in Settings.
//
// Without a database (old setup), a key is signed instead of stored:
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
  return dbEnabled() || secret() !== null;
}

const LIVE = "cl_live_";

export interface StoredKey {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
}

/** A new stored key. The full key is returned once; only its hash is saved. */
export async function createStoredKey(userId: string, name: string): Promise<{ key: string; id: string }> {
  const id = randomBytes(6).toString("hex");
  const key = LIVE + randomBytes(24).toString("base64url");
  await run("INSERT INTO api_keys (id, user_id, name, key_hash, shown_prefix) VALUES (?, ?, ?, ?, ?)", [
    id,
    userId,
    name.trim().slice(0, 60) || "API key",
    sha256(key),
    key.slice(0, LIVE.length + 4),
  ]);
  return { key, id };
}

export async function listKeys(userId: string): Promise<StoredKey[]> {
  return q<StoredKey>(
    `SELECT id, name, shown_prefix AS prefix, created_at, last_used_at FROM api_keys
      WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`,
    [userId],
  );
}

/** True if the key existed, belonged to this user and is now revoked. */
export async function revokeKey(userId: string, id: string): Promise<boolean> {
  const res = await run("UPDATE api_keys SET revoked_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ? AND revoked_at IS NULL", [id, userId]);
  return res.affectedRows === 1;
}

async function readStoredKey(key: string): Promise<ApiCaller | null> {
  if (!/^cl_live_[A-Za-z0-9_-]{20,64}$/.test(key)) return null;
  const row = await one<{ id: string; user_id: string; last_used_at: Date | null }>(
    "SELECT id, user_id, last_used_at FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL",
    [sha256(key)],
  );
  if (!row) return null;
  if (!row.last_used_at || Date.now() - new Date(row.last_used_at).getTime() > 600_000)
    await run("UPDATE api_keys SET last_used_at = UTC_TIMESTAMP() WHERE id = ?", [row.id]);
  return { user: String(row.user_id), keyId: row.id };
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
  if (dbEnabled()) return key ? readStoredKey(key) : null; // with accounts, only stored keys count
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
