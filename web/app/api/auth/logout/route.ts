import { NextResponse } from "next/server";
import { clearedCookie, endSession, tokenFrom } from "@/lib/session";

export async function POST(req: Request) {
  await endSession(tokenFrom(req));
  const res = NextResponse.json({ ok: true }, { headers: { "cache-control": "private, no-store" } });
  res.cookies.set(clearedCookie());
  return res;
}
