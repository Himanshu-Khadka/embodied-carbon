import { z } from "zod";
import { checkLogin, normalEmail } from "@/lib/accounts";
import { login as envLogin, makeSession as makeEnvSession } from "@/lib/auth";
import { body, json, problem, tooMany } from "@/lib/http";
import { log } from "@/lib/log";
import { clientIp, firstFull, record } from "@/lib/ratelimit";
import { authMode, sessionCookie, startSession } from "@/lib/session";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const Body = z.object({ email: z.string().trim().min(1).max(254), password: z.string().min(1).max(1000) });

const WINDOW = 15 * 60;

export async function POST(req: Request) {
  const mode = authMode();
  if (mode === "open") return json({ user: null });
  if (mode === "closed") return problem(503, "Sign-in is not set up on this site yet.");
  const input = await body(req, Body);
  if (input instanceof Response) return input;

  const ip = clientIp(req);
  const email = normalEmail(input.email);
  const buckets = { ip: `login:ip:${ip}`, email: `login:email:${email}` };
  const wait = await firstFull([
    { bucket: buckets.ip, max: 30, windowSec: WINDOW },
    { bucket: buckets.email, max: 8, windowSec: WINDOW },
  ]);
  if (wait) {
    log.warn("login rate limited", { ip });
    return tooMany(wait);
  }

  let id: string | null = null;
  let token = "";
  if (mode === "env") {
    id = envLogin(input.email, input.password);
    if (id) token = makeEnvSession(id);
  } else {
    const user = await checkLogin(email, input.password);
    if (user) {
      id = user.id;
      token = await startSession(user.id, req);
    }
  }
  if (!id) {
    await Promise.all([record(buckets.ip), record(buckets.email)]);
    log.warn("login failed", { ip });
    return problem(401, "Wrong email or password.");
  }
  log.info("login", { user: id });
  const res = NextResponse.json({ ok: true }, { headers: { "cache-control": "private, no-store" } });
  res.cookies.set(sessionCookie(token));
  return res;
}
