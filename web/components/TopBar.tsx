"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

// One app bar for every signed-in page: mark and wordmark, the two places (Reports, API),
// page actions passed in as children, then the account links.

export type Place = "reports" | "api" | "settings";

export function TopBar({ place, user, children }: { place?: Place; user?: string | null; children?: React.ReactNode }) {
  // pages that already asked who is signed in pass `user`; the rest ask here
  const [fetched, setFetched] = useState<string | null>(null);
  const asked = user !== undefined;
  useEffect(() => {
    if (asked) return;
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => setFetched(d.mode === "open" ? null : (d.user?.name ?? null)))
      .catch(() => setFetched(null));
  }, [asked]);
  const me = asked ? user : fetched;

  return (
    <header className="appbar">
      <div className="appbar-in">
        <Link className="brand" href="/" aria-label="Carbon Ledger, reports">
          <Mark />
          <span>Carbon Ledger</span>
        </Link>
        <nav className="places" aria-label="Main">
          <Link href="/" aria-current={place === "reports" ? "page" : undefined}>
            Reports
          </Link>
          <Link href="/developers" aria-current={place === "api" ? "page" : undefined}>
            API
          </Link>
        </nav>
        <span className="spacer" />
        {children && <div className="appbar-actions">{children}</div>}
        {me && (
          <div className="account">
            <span className="who" title={`Signed in as ${me}`}>
              {me}
            </span>
            <Link href="/settings" aria-current={place === "settings" ? "page" : undefined}>
              Settings
            </Link>
            <button
              className="link quiet-link"
              onClick={() => fetch("/api/auth/logout", { method: "POST" }).finally(() => window.location.assign("/login"))}
            >
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

/** The mark: a ledger page, two ruled lines and a total line. Brand green, no gradient. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 20 20" aria-hidden>
      <rect width="20" height="20" rx="3" fill="var(--brand)" />
      <path d="M5 6.5h10M5 10h10" stroke="var(--paper)" strokeWidth="1.4" opacity="0.6" />
      <path d="M5 14h10" stroke="var(--paper)" strokeWidth="2" />
    </svg>
  );
}
