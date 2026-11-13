import { type NextRequest, NextResponse } from "next/server";
import { authEnabled, COOKIE, readSession } from "@/lib/auth";

// Every page and API route needs a signed-in session, except the login page itself.
export function proxy(req: NextRequest) {
  if (!authEnabled()) return NextResponse.next();
  const { pathname } = req.nextUrl;
  const open = pathname === "/login" || pathname === "/api/login" || readSession(req.cookies.get(COOKIE)?.value);
  const res = open
    ? NextResponse.next()
    : pathname.startsWith("/api/")
      ? NextResponse.json({ detail: "sign in first" }, { status: 401 })
      : NextResponse.redirect(new URL("/login", req.url));
  res.headers.set("cache-control", "private, no-store"); // a shared cache must never serve one user's page to another
  return res;
}

// /api/analyze checks the session itself: proxy buffers request bodies and cuts them at 10 MB,
// which breaks drawing-set uploads. The public API (/api/v1, /api/mcp) uses API keys, not the session.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/analyze|api/v1|api/mcp).*)"],
};
