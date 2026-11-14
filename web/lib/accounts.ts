// Accounts in the database: sign-up, sign-in, password changes, one-time email links.

import { randomBytes } from "node:crypto";
import { one, run } from "@/lib/db";
import { type Prefs, readPrefs } from "@/lib/prefs";
import { hash, verify, verifyNobody, weakPassword } from "@/lib/password";
import { sha256, toUser, type User } from "@/lib/session";

export const normalEmail = (email: string) => email.trim().toLowerCase();

export function badEmail(email: string): string | null {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? null : "Enter a valid email address.";
}

const USER_COLS = "id, email, name, plan, email_verified_at";

export async function userById(id: string): Promise<User | null> {
  if (!/^\d+$/.test(id)) return null;
  const row = await one(`SELECT ${USER_COLS} FROM users WHERE id = ?`, [id]);
  return row ? toUser(row as Parameters<typeof toUser>[0]) : null;
}

export async function userByEmail(email: string): Promise<User | null> {
  const row = await one(`SELECT ${USER_COLS} FROM users WHERE email = ?`, [normalEmail(email)]);
  return row ? toUser(row as Parameters<typeof toUser>[0]) : null;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string; status: number };

export async function createUser(input: { email: string; name: string; password: string }): Promise<Result<User>> {
  const email = normalEmail(input.email);
  const name = input.name.trim();
  const bad = badEmail(email) ?? (name ? null : "Enter your name.") ?? weakPassword(input.password, email, name);
  if (bad) return { ok: false, error: bad, status: 400 };
  const passwordHash = await hash(input.password);
  try {
    const res = await run("INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)", [email, name, passwordHash]);
    return { ok: true, value: { id: String(res.insertId), email, name, plan: "free", verified: false } };
  } catch (e) {
    if ((e as { code?: string }).code === "ER_DUP_ENTRY")
      return { ok: false, error: "An account with this email already exists. Sign in or reset the password.", status: 409 };
    throw e;
  }
}

/** The user if the email and password match. Re-hashes passwords stored with older settings. */
export async function checkLogin(email: string, password: string): Promise<User | null> {
  const row = await one<{ password_hash: string } & Parameters<typeof toUser>[0]>(
    `SELECT ${USER_COLS}, password_hash FROM users WHERE email = ?`,
    [normalEmail(email)],
  );
  if (!row) {
    await verifyNobody(password);
    return null;
  }
  const { ok, stale } = await verify(password, row.password_hash);
  if (!ok) return null;
  if (stale) await run("UPDATE users SET password_hash = ? WHERE id = ?", [await hash(password), row.id]);
  return toUser(row);
}

export async function passwordMatches(userId: string, password: string): Promise<boolean> {
  const row = await one<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", [userId]);
  return !!row && (await verify(password, row.password_hash)).ok;
}

export async function setPassword(user: User, password: string): Promise<string | null> {
  const bad = weakPassword(password, user.email, user.name);
  if (bad) return bad;
  await run("UPDATE users SET password_hash = ? WHERE id = ?", [await hash(password), user.id]);
  return null;
}

export type TokenPurpose = "reset" | "verify";
const TTL_MIN: Record<TokenPurpose, number> = { reset: 60, verify: 7 * 24 * 60 };

/** A single-use link token. Older unused tokens of the same kind stop working. */
export async function makeEmailToken(userId: string, purpose: TokenPurpose): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await run("UPDATE email_tokens SET used_at = UTC_TIMESTAMP() WHERE user_id = ? AND purpose = ? AND used_at IS NULL", [
    userId,
    purpose,
  ]);
  await run(
    `INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at) VALUES (?, ?, ?, UTC_TIMESTAMP() + INTERVAL ${TTL_MIN[purpose]} MINUTE)`,
    [sha256(token), userId, purpose],
  );
  return token;
}

/** Spends a token. Returns its user id, or null if unknown, used or expired. */
export async function spendEmailToken(token: string, purpose: TokenPurpose): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(token)) return null;
  const hashToken = sha256(token);
  const row = await one<{ user_id: string }>(
    "SELECT user_id FROM email_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()",
    [hashToken, purpose],
  );
  if (!row) return null;
  // the WHERE used_at IS NULL makes this the single winner if two requests race
  const res = await run("UPDATE email_tokens SET used_at = UTC_TIMESTAMP() WHERE token_hash = ? AND used_at IS NULL", [hashToken]);
  return res.affectedRows === 1 ? String(row.user_id) : null;
}

export async function markVerified(userId: string) {
  await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()) WHERE id = ?", [userId]);
}

export async function getPrefs(userId: string): Promise<Prefs> {
  const row = await one<{ prefs: string | null }>("SELECT prefs FROM users WHERE id = ?", [userId]);
  return readPrefs(row?.prefs);
}

export async function savePrefs(userId: string, prefs: Prefs) {
  await run("UPDATE users SET prefs = ? WHERE id = ?", [JSON.stringify(prefs), userId]);
}

/** New name and/or email. A new email must be confirmed again. */
export async function updateProfile(user: User, input: { name?: string; email?: string }): Promise<Result<User>> {
  const name = (input.name ?? user.name).trim();
  const email = normalEmail(input.email ?? user.email);
  const bad = (name ? null : "Enter your name.") ?? badEmail(email);
  if (bad) return { ok: false, error: bad, status: 400 };
  const emailChanged = email !== user.email;
  try {
    await run(
      `UPDATE users SET name = ?, email = ?${emailChanged ? ", email_verified_at = NULL" : ""} WHERE id = ?`,
      [name, email, user.id],
    );
  } catch (e) {
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") return { ok: false, error: "Another account uses that email.", status: 409 };
    throw e;
  }
  return { ok: true, value: { ...user, name, email, verified: emailChanged ? false : user.verified } };
}

/** Deletes the user; sessions, keys, links (and later projects) go with it (ON DELETE CASCADE). */
export async function deleteUser(userId: string) {
  await run("DELETE FROM users WHERE id = ?", [userId]);
}
