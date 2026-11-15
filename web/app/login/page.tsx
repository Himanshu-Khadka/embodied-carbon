"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthShell, ErrorLine, nextPath, postJson, useSubmit } from "@/components/AuthForm";

interface Me {
  mode: "accounts" | "env" | "open" | "closed";
  signup: boolean;
  reset: boolean;
  database?: { state: "off" | "ok" | "error"; problem?: string };
}

export default function Login() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then(setMe)
      .catch(() => setMe(null));
  }, []);

  const { error, busy, onSubmit } = useSubmit(async (form) => {
    const res = await postJson("/api/auth/login", { email: form.get("email"), password: form.get("password") });
    if (!res.ok) return String(res.data.detail ?? "Could not sign in.");
    window.location.assign(nextPath());
    return null;
  });

  const env = me?.mode === "env";
  return (
    <AuthShell>
      <form className="auth-card" onSubmit={onSubmit}>
        <h1>Sign in</h1>
        {me?.mode === "closed" && <p className="lead">Sign-in is not set up on this site yet.</p>}
        {me?.database?.state === "error" && <ErrorLine text={`Sign-in is down: ${me.database.problem}.`} />}
        <label>
          {env ? "Name" : "Email"}
          <input name="email" type={env ? "text" : "email"} autoComplete={env ? "username" : "email"} required autoFocus />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <ErrorLine text={error} />
        <button className="btn primary wide" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <p className="auth-links">
          {me?.reset && <Link href="/forgot">Forgot password</Link>}
          {me?.signup && <Link href="/signup">Create an account</Link>}
        </p>
      </form>
    </AuthShell>
  );
}
