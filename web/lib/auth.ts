import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// Login gate. Accounts live in the host's env, never in the repo:
//   AUTH_USERS  = "name:scrypt.<salt>.<hash>,other:scrypt...."  (make a hash with scripts/hash-password.mjs)
//   AUTH_SECRET = long random string that signs the session cookie
// With AUTH_USERS unset the gate is off (local dev).

export const COOKIE = "cl_session";
const WEEK = 7 * 24 * 3600;

export function authEnabled(): boolean {
  return !!process.env.AUTH_USERS?.trim();
}

function users(): Map<string, string> {
  const out = new Map<string, string>();
  for (const entry of (process.env.AUTH_USERS ?? "").split(",")) {
    const at = entry.indexOf(":");
    if (at > 0) out.set(entry.slice(0, at).trim().toLowerCase(), entry.slice(at + 1).trim());
  }
  return out;
}

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")): string {
  // dots, not $: hosts that write env to a .env file expand $words
  return `scrypt.${salt}.${scryptSync(password, salt, 32).toString("hex")}`;
}

export function checkPassword(password: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split(/[.$]/);
  if (kind !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "hex");
  const got = scryptSync(password, salt, want.length);
  return got.length === want.length && timingSafeEqual(got, want);
}

export function login(name: string, password: string): string | null {
  const user = name.trim().toLowerCase();
  const stored = users().get(user);
  // still spend the scrypt time on unknown names so timing doesn't reveal them
  const ok = checkPassword(password, stored ?? hashPassword("x", "0"));
  return stored && ok ? user : null;
}

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error("AUTH_SECRET must be set (16+ characters) when AUTH_USERS is set");
  return s;
}

const sign = (body: string) => createHmac("sha256", secret()).update(body).digest("base64url");

export function makeSession(user: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: user, exp: Math.floor(now / 1000) + WEEK })).toString("base64url");
  return `${body}.${sign(body)}`;
}

/** The user name in a valid, unexpired session cookie, else null. */
export function readSession(token: string | undefined, now = Date.now()): string | null {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { u, exp } = JSON.parse(Buffer.from(body, "base64url").toString());
    if (typeof u !== "string" || !(exp > now / 1000) || !users().has(u)) return null;
    return u;
  } catch {
    return null;
  }
}

export const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: WEEK,
};
