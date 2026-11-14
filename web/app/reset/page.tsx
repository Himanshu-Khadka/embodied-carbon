"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthShell, ErrorLine, postJson, useSubmit } from "@/components/AuthForm";

export default function Reset() {
  const [done, setDone] = useState(false);
  const { error, busy, onSubmit } = useSubmit(async (form) => {
    if (form.get("password") !== form.get("again")) return "The two passwords differ.";
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    const res = await postJson("/api/auth/reset", { token, password: form.get("password") });
    if (!res.ok) return String(res.data.detail ?? "Could not set the password.");
    setDone(true);
    return null;
  });

  return (
    <AuthShell>
      <form className="start login" onSubmit={onSubmit}>
        <p className="eyebrow">Embodied carbon report</p>
        <h1>New password</h1>
        {done ? (
          <p className="lead">Password changed. Every device was signed out.</p>
        ) : (
          <>
            <label>
              New password
              <input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} autoFocus />
              <span className="hint">10 characters or more.</span>
            </label>
            <label>
              Again
              <input name="again" type="password" autoComplete="new-password" required />
            </label>
            <ErrorLine text={error} />
            <button className="btn" disabled={busy}>
              {busy ? "Saving…" : "Set password"}
            </button>
          </>
        )}
        <p className="auth-links">
          <Link href="/login">Sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
