"use client";

import { useState } from "react";

export default function Login() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: form.get("name"), password: form.get("password") }),
    }).catch(() => null);
    if (res?.ok) {
      window.location.href = "/";
      return;
    }
    setBusy(false);
    setError(res ? ((await res.json().catch(() => ({}))).detail ?? "Could not sign in.") : "The server is not reachable.");
  }

  return (
    <>
      <div className="topbar">
        <span className="wordmark">Carbon Ledger</span>
      </div>
      <main>
        <form className="start login" onSubmit={submit}>
          <p className="eyebrow">Embodied carbon report</p>
          <h1>Sign in</h1>
          <p className="lead">Read a drawing set and get its A1–A3 carbon. Ask your team for a login.</p>
          <label>
            Name
            <input name="name" autoComplete="username" required autoFocus />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </main>
    </>
  );
}
