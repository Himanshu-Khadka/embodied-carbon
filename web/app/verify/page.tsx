"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthShell, postJson } from "@/components/AuthForm";

export default function Verify() {
  const [state, setState] = useState<"checking" | "ok" | string>("checking");
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    postJson("/api/auth/verify", { token }).then((r) => setState(r.ok ? "ok" : String(r.data.detail ?? "Could not confirm.")));
  }, []);

  return (
    <AuthShell>
      <div className="start login">
        <p className="eyebrow">Embodied carbon report</p>
        <h1>Email</h1>
        <p className="lead">{state === "checking" ? "Checking…" : state === "ok" ? "Email confirmed." : state}</p>
        <p className="auth-links">
          <Link href="/">Open Carbon Ledger</Link>
        </p>
      </div>
    </AuthShell>
  );
}
