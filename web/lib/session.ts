// Who is signed in. One place decides, for pages, API routes and proxy.ts.
//
// Modes, picked from the environment:
//   accounts  DATABASE_URL set: real accounts and sessions in the database (production).
//   env       AUTH_USERS set, no database: the old fixed-login gate (lib/auth.ts), kept until the move.
//   open      neither, outside production: no sign-in, everyone is "local" (development).
//   closed    neither, in production: nobody gets in. A live site must never be open by accident;
//             AUTH_DISABLED=1 opens it on purpose (a private demo box).

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { dbEnabled, one, run } from "@/lib/db";
import { readSession as readEnvSession } from "@/lib/auth";

export type AuthMode = "accounts" | "env" | "open" | "closed";

export interface User {
  id: string;
  email: string;
  name: string;
  plan: string;
  verified: boolean;
}

export const LOCAL_USER: User = { id: "local", email: "local", name: "Local", plan: "free", verified: true };
export const SESSION_DAYS = 30; // idle limit: each visit pushes the end out again

export function authMode(): AuthMode {
  if (dbEnabled()) return "accounts";
  if (process.env.AUTH_USERS?.trim()) return "env";
  if (process.env.NODE_ENV === "production" && process.env.AUTH_DISABLED !== "1") return "closed";
  return "open";
}

/** __Host- cookies can only be set over HTTPS by this exact host: no subdomain can overwrite them. */
export function cookieName(): string {
  return process.env.NODE_ENV === "production" ? "__Host-cl_session" : "cl_session";
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

interface UserRow {
  id: string;
  email: string;
  name: string;
  plan: string;
  email_verified_at: Date | null;
}

export const toUser = (r: UserRow): User => ({
  id: String(r.id),
  email: r.email,
  name: r.name,
  plan: r.plan,
  verified: !!r.email_verified_at,
});

/** The user behind a session cookie value, or null. */
export async function userFromToken(token: string | undefined | null): Promise<User | null> {
  const mode = authMode();
  if (mode === "open") return LOCAL_USER;
  if (mode === "closed" || !token) return null;
  if (mode === "env") {
    const name = readEnvSession(token);
    return name ? { id: name, email: name, name, plan: "free", verified: true } : null;
  }
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(token)) return null;
  const hash = sha256(token);
  const row = await one<UserRow & { last_seen_at: Date }>(
    `SELECT u.id, u.email, u.name, u.plan, u.email_verified_at, s.last_seen_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP()`,
    [hash],
  );
  if (!row) return null;
  if (Date.now() - new Date(row.last_seen_at).getTime() > 3600_000) {
    // slide the idle limit at most once an hour, not on every request
    await run(
      `UPDATE sessions SET last_seen_at = UTC_TIMESTAMP(), expires_at = UTC_TIMESTAMP() + INTERVAL ${SESSION_DAYS} DAY WHERE token_hash = ?`,
      [hash],
    );
  }
  return toUser(row);
}

/** Session cookie value from a raw Cookie header (for code that only has the Request). */
export function tokenFrom(req: Request): string | null {
  const name = cookieName();
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export async function userFromRequest(req: Request): Promise<User | null> {
  return userFromToken(tokenFrom(req));
}

/** In a route handler or server component. */
export async function currentUser(): Promise<User | null> {
  return userFromToken((await cookies()).get(cookieName())?.value);
}

/** New session for a user; returns the cookie value. */
export async function startSession(userId: string, req: Request): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await run(
    `INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent)
     VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL ${SESSION_DAYS} DAY, ?, ?)`,
    [
      sha256(token),
      userId,
      (req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim().slice(0, 45) || null,
      (req.headers.get("user-agent") ?? "").slice(0, 255) || null,
    ],
  );
  return token;
}

export async function endSession(token: string | null | undefined) {
  if (token && authMode() === "accounts") await run("DELETE FROM sessions WHERE token_hash = ?", [sha256(token)]);
}

/** Sign out everywhere (after a password change or reset), optionally keeping one session. */
export async function endAllSessions(userId: string, keepToken?: string | null) {
  if (keepToken) await run("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", [userId, sha256(keepToken)]);
  else await run("DELETE FROM sessions WHERE user_id = ?", [userId]);
}

export function sessionCookie(token: string) {
  return {
    name: cookieName(),
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  };
}

export function clearedCookie() {
  return { ...sessionCookie(""), maxAge: 0 };
}

/** For route handlers: the user, or a 401 response to return. */
export async function requireUser(req?: Request): Promise<User | Response> {
  const user = req ? await userFromRequest(req) : await currentUser();
  return user ?? Response.json({ detail: "sign in first" }, { status: 401, headers: { "cache-control": "no-store" } });
}

export async function dbReady(): Promise<boolean> {
  if (!dbEnabled()) return false;
  return !!(await one("SELECT 1 AS ok"));
}
