"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

// The shell of every signed-in page: a rail with the mark, the places and the account,
// and a work bar for the page's own actions (passed in as children).

export type Place = "reports" | "api" | "settings";

// One 1.5 px stroke for every icon in the rail.
const ICONS: Record<Place, React.ReactNode> = {
  reports: <path d="M4 2.5h6l3 3V15.5H4zM10 2.5v3h3M6.5 9h5M6.5 12h5" />,
  api: <path d="M6.5 5 3 9l3.5 4M11.5 5 15 9l-3.5 4" />,
  settings: <path d="M3 5.5h7M13 5.5h2M3 12.5h2M8 12.5h7M10 3.5v4h3v-4zM5 10.5v4h3v-4z" />,
};
const Icon = ({ of }: { of: Place }) => (
  <svg className="nav-icon" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
    {ICONS[of]}
  </svg>
);

export function TopBar({ place, user, title, children }: { place?: Place; user?: string | null; title?: string; children?: React.ReactNode }) {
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
      <div className="rail">
        <Link className="brand" href="/" aria-label="Carbon Ledger, reports">
          <Mark />
          <span>Carbon Ledger</span>
        </Link>
        <nav className="places" aria-label="Main">
          <Link href="/" aria-current={place === "reports" ? "page" : undefined}>
            <Icon of="reports" />
            Reports
          </Link>
          <Link href="/developers" aria-current={place === "api" ? "page" : undefined}>
            <Icon of="api" />
            API
          </Link>
          {me && (
            <Link href="/settings" aria-current={place === "settings" ? "page" : undefined}>
              <Icon of="settings" />
              Settings
            </Link>
          )}
        </nav>
        {me && (
          <div className="account">
            <span className="avatar" aria-hidden>
              {me.trim().charAt(0).toUpperCase()}
            </span>
            <span className="who" title={`Signed in as ${me}`}>
              {me}
            </span>
            <button
              className="link quiet-link"
              onClick={() => fetch("/api/auth/logout", { method: "POST" }).finally(() => window.location.assign("/login"))}
            >
              Sign out
            </button>
          </div>
        )}
      </div>
      {(children || title) && (
        <div className="workbar">
          {title && <p className="workbar-title">{title}</p>}
          {children}
        </div>
      )}
    </header>
  );
}

/** The mark: the three signs every number wears. Square: read from the drawings. Circle: the builder's answer. Triangle: still to confirm. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 22 22" aria-hidden>
      <rect x="1" y="1" width="9" height="9" fill="var(--sign-drawn)" />
      <circle cx="16.5" cy="5.5" r="4.5" fill="var(--sign-yours)" />
      <path d="M11 12.5 20 21H2z" fill="var(--sign-open)" />
    </svg>
  );
}
