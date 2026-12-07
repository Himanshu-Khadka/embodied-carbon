import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteUser, getPrefs, passwordMatches, updateProfile } from "@/lib/accounts";
import { accountUser } from "@/lib/account-route";
import { sendVerifyEmail } from "@/lib/auth-flow";
import { dropUnused } from "@/lib/drawings";
import { body, json, problem } from "@/lib/http";
import { drawingsOf } from "@/lib/projects";
import { log } from "@/lib/log";
import { clearedCookie } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The signed-in user's profile and defaults. */
export async function GET() {
  const user = await accountUser();
  if (user instanceof Response) return user;
  return json({ user, prefs: await getPrefs(user.id) });
}

const Profile = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().min(3).max(254).optional(),
  password: z.string().max(200).optional(), // needed to change the email
});

export async function PATCH(req: Request) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const input = await body(req, Profile);
  if (input instanceof Response) return input;
  const newEmail = input.email && input.email.trim().toLowerCase() !== user.email;
  if (newEmail && !(input.password && (await passwordMatches(user.id, input.password))))
    return problem(403, "Enter your current password to change the email.");
  const res = await updateProfile(user, input);
  if (!res.ok) return problem(res.status, res.error);
  if (newEmail) {
    log.info("email changed", { user: user.id });
    await sendVerifyEmail(res.value, req).catch(() => false);
  }
  return json({ user: res.value });
}

const Delete = z.object({ password: z.string().min(1).max(200) });

/** Deletes the account and everything in it. Needs the password. */
export async function DELETE(req: Request) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const input = await body(req, Delete);
  if (input instanceof Response) return input;
  if (!(await passwordMatches(user.id, input.password))) return problem(403, "Wrong password.");
  const pdfs = await drawingsOf(user.id);
  await deleteUser(user.id);
  await dropUnused(pdfs); // one the engine misses is swept after a later read (lib/drawings.ts)
  log.info("account deleted", { user: user.id });
  const res = NextResponse.json({ ok: true }, { headers: { "cache-control": "private, no-store" } });
  res.cookies.set(clearedCookie());
  return res;
}
