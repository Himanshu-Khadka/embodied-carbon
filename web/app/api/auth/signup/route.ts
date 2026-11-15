import { NextResponse } from "next/server";
import { z } from "zod";
import { createUser } from "@/lib/accounts";
import { sendVerifyEmail, signupOpen } from "@/lib/auth-flow";
import { body, problem, tooMany } from "@/lib/http";
import { log } from "@/lib/log";
import { clientIp, firstFull, record } from "@/lib/ratelimit";
import { authMode, sessionCookie, startSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const Body = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(200),
});

export async function POST(req: Request) {
  if (authMode() !== "accounts" || !signupOpen()) return problem(403, "Sign-up is closed on this site.");
  const input = await body(req, Body);
  if (input instanceof Response) return input;
  const bucket = `signup:ip:${clientIp(req)}`;
  const wait = await firstFull([{ bucket, max: 5, windowSec: 3600 }]);
  if (wait) return tooMany(wait);
  await record(bucket);

  const made = await createUser(input);
  if (!made.ok) return problem(made.status, made.error);
  const user = made.value;
  log.info("signup", { user: user.id });
  await sendVerifyEmail(user, req).catch((e) => log.error("verify mail failed", { error: e }));
  const res = NextResponse.json({ ok: true }, { status: 201, headers: { "cache-control": "private, no-store" } });
  res.cookies.set(sessionCookie(await startSession(user.id, req)));
  return res;
}
