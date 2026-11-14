"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthShell, ErrorLine, postJson, useSubmit } from "@/components/AuthForm";

export default function Forgot() {
  const [sent, setSent] = useState(false);
  const { error, busy, onSubmit } = useSubmit(async (form) => {
    const res = await postJson("/api/auth/forgot", { email: form.get("email") });
    if (!res.ok) return String(res.data.detail ?? "Could not send the email.");
    setSent(true);
    return null;
  });

  return (
    <AuthShell>
      <form className="start login" onSubmit={onSubmit}>
        <p className="eyebrow">Embodied carbon report</p>
        <h1>Reset password</h1>
        {sent ? (
          <p className="lead">If that email has an account, a link is on its way. It works for one hour.</p>
        ) : (
          <>
            <label>
              Email
              <input name="email" type="email" autoComplete="email" required autoFocus />
            </label>
            <ErrorLine text={error} />
            <button className="btn" disabled={busy}>
              {busy ? "Sending…" : "Send link"}
            </button>
          </>
        )}
        <p className="auth-links">
          <Link href="/login">Back to sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
