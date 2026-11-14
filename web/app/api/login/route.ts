import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { authEnabled, COOKIE, cookieOptions, login, makeSession, readSession } from "@/lib/auth";
import { log } from "@/lib/log";

const Body = z.object({ name: z.string().trim().min(1).max(200), password: z.string().min(1).max(1000) });

export const dynamic = "force-dynamic";

/** Who is signed in; { enabled: false } when the gate is off. */
export async function GET() {
  const user = readSession((await cookies()).get(COOKIE)?.value);
  // names only, never values: shows whether the host passed the login settings to the app
  const env = Object.keys(process.env).filter((k) => /^\W*auth_/i.test(k));
  return NextResponse.json({ enabled: authEnabled(), user, env }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(req: Request) {
  if (!authEnabled()) return NextResponse.json({ user: null });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ detail: "send a name and password" }, { status: 400 });
  const user = login(body.data.name, body.data.password);
  if (!user) {
    log.warn("login failed", { ip: req.headers.get("x-forwarded-for")?.split(",")[0] });
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return NextResponse.json({ detail: "Wrong name or password." }, { status: 401 });
  }
  log.info("login", { user });
  const res = NextResponse.json({ user });
  res.cookies.set(COOKIE, makeSession(user), cookieOptions);
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ user: null });
  res.cookies.set(COOKIE, "", { ...cookieOptions, maxAge: 0 });
  return res;
}
