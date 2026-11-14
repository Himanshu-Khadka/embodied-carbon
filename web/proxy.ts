import { type NextRequest, NextResponse } from "next/server";
import { authEnabled, COOKIE, readSession } from "@/lib/auth";
import { crossSite, csp } from "@/lib/security";

// Runs before every page and most API routes:
//  1. refuses cross-site form posts (CSRF),
//  2. sends signed-out visitors to /login,
//  3. gives each page a fresh script nonce for the Content Security Policy.
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const api = pathname.startsWith("/api/");
  if (crossSite(req)) return NextResponse.json({ detail: "cross-site request refused" }, { status: 403 });

  if (authEnabled()) {
    const open = pathname === "/login" || pathname === "/api/login" || readSession(req.cookies.get(COOKIE)?.value);
    if (!open) {
      const res = api
        ? NextResponse.json({ detail: "sign in first" }, { status: 401 })
        : NextResponse.redirect(new URL("/login", req.url));
      res.headers.set("cache-control", "private, no-store");
      return res;
    }
  }

  let res: NextResponse;
  if (api) {
    res = NextResponse.next();
  } else {
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    const policy = csp(nonce);
    const headers = new Headers(req.headers);
    headers.set("x-nonce", nonce);
    headers.set("content-security-policy", policy); // Next reads the nonce from here
    res = NextResponse.next({ request: { headers } });
    res.headers.set("content-security-policy", policy);
  }
  res.headers.set("cache-control", "private, no-store"); // a shared cache must never serve one user's page to another
  return res;
}

// /api/analyze checks the session and origin itself: proxy buffers request bodies and cuts them at 10 MB,
// which breaks drawing-set uploads. The public API (/api/v1, /api/mcp) uses API keys, not cookies.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/analyze|api/v1|api/mcp).*)"],
};
