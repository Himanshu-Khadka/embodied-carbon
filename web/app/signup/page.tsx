"use client";

import Link from "next/link";
import { AuthShell, ErrorLine, postJson, useSubmit } from "@/components/AuthForm";

export default function Signup() {
  const { error, busy, onSubmit } = useSubmit(async (form) => {
    const res = await postJson("/api/auth/signup", {
      name: form.get("name"),
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!res.ok) return String(res.data.detail ?? "Could not create the account.");
    window.location.assign("/");
    return null;
  });

  return (
    <AuthShell>
      <form className="start login" onSubmit={onSubmit}>
        <p className="eyebrow">Embodied carbon report</p>
        <h1>Create an account</h1>
        <label>
          Name
          <input name="name" autoComplete="name" required maxLength={100} autoFocus />
        </label>
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required maxLength={254} />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} />
          <span className="hint">10 characters or more.</span>
        </label>
        <ErrorLine text={error} />
        <button className="btn" disabled={busy}>
          {busy ? "Creating…" : "Create account"}
        </button>
        <p className="auth-links">
          <Link href="/login">I have an account</Link>
        </p>
      </form>
    </AuthShell>
  );
}
