"use client";

import Link from "next/link";
import { useState } from "react";
import { Mark } from "@/components/TopBar";

// Shared frame for the sign-in pages: wordmark, one short form, one error line.

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth">
      <Link className="brand" href="/">
        <Mark size={24} />
        <span>Carbon Ledger</span>
      </Link>
      {children}
      <p className="auth-foot">Embodied carbon from residential drawing sets</p>
    </main>
  );
}

export async function postJson(url: string, body: unknown, method = "POST"): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!res) return { ok: false, status: 0, data: { detail: "The server is not reachable." } };
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export function useSubmit(run: (form: FormData) => Promise<string | null>) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const problem = await run(new FormData(e.currentTarget));
    setBusy(false);
    if (problem) setError(problem);
  }
  return { error, busy, onSubmit };
}

export function ErrorLine({ text }: { text: string }) {
  return text ? (
    <p className="error" role="alert">
      {text}
    </p>
  ) : null;
}

/** Same-site path to go to after signing in; anything else falls back to "/". */
export function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next") ?? "/";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}
