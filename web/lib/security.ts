// Browser-facing security rules shared by proxy.ts and the routes it skips.

/** Content Security Policy for pages. Scripts run only from this site, with this request's nonce. */
export function csp(nonce: string, dev = process.env.NODE_ENV === "development"): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // React style={{...}} props are inline style attributes; nonces can't cover those
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** Headers every response gets (pages, API, static files). Set in next.config.ts. */
export function staticHeaders(prod = process.env.NODE_ENV === "production"): { key: string; value: string }[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    ...(prod ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
  ];
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF check for routes signed in by cookie. Another site can make a browser send our cookie
 * with a form post, but it can't fake the Origin header, so a state-changing request must come
 * from a page on this site. API-key routes (/api/v1, /api/mcp) don't use cookies and skip this.
 */
export function crossSite(req: Request): boolean {
  if (!UNSAFE.has(req.method.toUpperCase())) return false;
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite === "same-origin") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true; // every current browser sends Origin on POST
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return true;
  }
  const allowed = new Set(
    [req.headers.get("x-forwarded-host"), req.headers.get("host"), ...(process.env.APP_URL ? [new URL(process.env.APP_URL).host] : [])]
      .flatMap((h) => (h ?? "").split(","))
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
  return !allowed.has(host.toLowerCase());
}
