"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ErrorLine, postJson } from "@/components/AuthForm";
import { JURISDICTIONS } from "@/lib/prefs";
import { TopBar } from "@/components/TopBar";

// Settings: one report sheet, one section per topic, each with its own save.

interface User {
  id: string;
  email: string;
  name: string;
  plan: string;
  verified: boolean;
}
interface Prefs {
  jurisdiction?: string;
  pile_length_m?: number;
}
interface Key {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
}
interface Session {
  current: boolean;
  last_seen_at: string;
  device: string | null;
}

const day = (s: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "Never");

function browserName(ua: string | null): string {
  if (!ua) return "Unknown device";
  const b = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${b} on ${os}` : b;
}

/** A section's own submit state: busy, error line, and a short "Saved" note. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const run = useCallback(async (fn: () => Promise<string | null>, ok = "Saved.") => {
    setBusy(true);
    setError("");
    setNote("");
    const problem = await fn();
    setBusy(false);
    if (problem) setError(problem);
    else setNote(ok);
  }, []);
  return { busy, error, note, run };
}

export default function Settings() {
  const [user, setUser] = useState<User | null>(null);
  const [prefs, setPrefs] = useState<Prefs>({});
  const [keys, setKeys] = useState<Key[]>([]);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [unavailable, setUnavailable] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/account").catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) return setUnavailable(data.detail ?? "Settings are not available.");
    setUser(data.user);
    setPrefs(data.prefs ?? {});
    fetch("/api/keys").then((r) => r.json()).then((d) => setKeys(d.keys ?? [])).catch(() => {});
    fetch("/api/account/sessions").then((r) => r.json()).then((d) => setSessions(d.sessions ?? [])).catch(() => {});
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const profile = useAction();
  const password = useAction();
  const defaults = useAction();
  const keyAct = useAction();
  const devices = useAction();
  const del = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const fail = (r: { data: Record<string, unknown> }, fallback: string) => String(r.data.detail ?? fallback);

  return (
    <>
      <TopBar place="settings" />
      <main>
        <div className="sheet settings">
          <h1>Settings</h1>
          {unavailable && <p className="lead">{unavailable}</p>}
          <div className="set-layout">
          {user && (
            <nav className="set-nav" aria-label="Settings sections">
              {SECTIONS.map(([id, label]) => (
                <a key={id} href={`#${id}`}>
                  {label}
                </a>
              ))}
            </nav>
          )}

          {user && (
            <div className="set-main">
              <Section id="profile" title="Profile" note="Your name and sign-in email.">
              <form
                className="set-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  profile.run(async () => {
                    const r = await postJson("/api/account", { name: f.get("name"), email: f.get("email"), password: f.get("password") || undefined }, "PATCH");
                    if (!r.ok) return fail(r, "Could not save.");
                    setUser(r.data.user as User);
                    return null;
                  });
                }}
              >
                <label>
                  Name
                  <input name="name" defaultValue={user.name} required maxLength={100} />
                </label>
                <label>
                  Email
                  <input name="email" type="email" defaultValue={user.email} required maxLength={254} />
                  <span className="hint">
                    {user.verified ? (
                      "Confirmed."
                    ) : (
                      <>
                        Not confirmed.{" "}
                        <button
                          type="button"
                          className="link"
                          onClick={() =>
                            profile.run(async () => {
                              const r = await postJson("/api/auth/verify", {}, "PUT");
                              return r.ok ? null : fail(r, "Could not send.");
                            }, "Link sent.")
                          }
                        >
                          Send the link again
                        </button>
                      </>
                    )}
                  </span>
                </label>
                <label>
                  Current password
                  <input name="password" type="password" autoComplete="current-password" maxLength={200} />
                  <span className="hint">Only to change the email.</span>
                </label>
                <Row action={profile} label="Save profile" />
              </form>

              </Section>

              <Section id="password" title="Password" note="Changing it signs out your other devices.">
              <form
                className="set-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const f = new FormData(form);
                  password.run(async () => {
                    if (f.get("password") !== f.get("again")) return "The two new passwords differ.";
                    const r = await postJson("/api/account/password", { current: f.get("current"), password: f.get("password") });
                    if (!r.ok) return fail(r, "Could not change the password.");
                    form.reset();
                    return null;
                  }, "Changed. Other devices were signed out.");
                }}
              >
                <label>
                  Current password
                  <input name="current" type="password" autoComplete="current-password" required maxLength={200} />
                </label>
                <label>
                  New password
                  <input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} />
                  <span className="hint">10 characters or more.</span>
                </label>
                <label>
                  Again
                  <input name="again" type="password" autoComplete="new-password" required />
                </label>
                <Row action={password} label="Change password" />
              </form>

              </Section>

              <Section id="defaults" title="Report defaults" note="Filled in on every new report. The drawings win where they give a value.">
              <form
                className="set-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const pile = String(f.get("pile") ?? "").trim();
                  const next: Prefs = { jurisdiction: String(f.get("jurisdiction") ?? "") };
                  if (pile) next.pile_length_m = Number(pile);
                  defaults.run(async () => {
                    const r = await postJson("/api/account/prefs", next, "PUT");
                    if (!r.ok) return fail(r, "Could not save.");
                    setPrefs(next);
                    return null;
                  });
                }}
              >
                <label>
                  Jurisdiction
                  <select name="jurisdiction" defaultValue={prefs.jurisdiction ?? ""} key={prefs.jurisdiction ?? ""}>
                    {JURISDICTIONS.map((j) => (
                      <option key={j} value={j}>
                        {j || "Not set"}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Screw pile length, m
                  <input name="pile" type="number" min={1} max={30} step={0.1} defaultValue={prefs.pile_length_m ?? ""} key={prefs.pile_length_m ?? "none"} placeholder="6" />
                  <span className="hint">Used when the drawings don&apos;t give it.</span>
                </label>
                <Row action={defaults} label="Save defaults" />
              </form>

              </Section>

              <Section id="keys" title="API keys" note="For scripts, spreadsheets and AI tools.">
              {newKey && (
                <div className="set-newkey">
                  <code>{newKey}</code>
                  <p className="api-note">Copy it now. It is not shown again.</p>
                </div>
              )}
              {keys.length > 0 && (
                <table className="set-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Starts with</th>
                      <th>Made</th>
                      <th>Last used</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map((k) => (
                      <tr key={k.id}>
                        <td>{k.name}</td>
                        <td className="code">{k.prefix}…</td>
                        <td>{day(k.created_at)}</td>
                        <td>{day(k.last_used_at)}</td>
                        <td className="num">
                          <button
                            className="link"
                            onClick={() =>
                              keyAct.run(async () => {
                                const r = await postJson(`/api/keys/${k.id}`, {}, "DELETE");
                                if (!r.ok) return fail(r, "Could not revoke.");
                                setKeys((all) => all.filter((x) => x.id !== k.id));
                                return null;
                              }, "Revoked.")
                            }
                          >
                            Revoke
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <form
                className="set-form set-inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const f = new FormData(form);
                  keyAct.run(async () => {
                    const r = await postJson("/api/keys", { name: f.get("name") || "API key" });
                    if (!r.ok) return fail(r, "Could not make a key.");
                    setNewKey(String(r.data.key));
                    form.reset();
                    fetch("/api/keys").then((x) => x.json()).then((d) => setKeys(d.keys ?? []));
                    return null;
                  }, "Key made.");
                }}
              >
                <label>
                  New key name
                  <input name="name" maxLength={60} placeholder="e.g. Excel sheet" />
                </label>
                <Row action={keyAct} label="Make key" />
              </form>
              <p className="api-note">
                How to use a key: <Link className="link" href="/developers">API</Link>.
              </p>

              </Section>

              <Section id="devices" title="Signed-in devices" note="Browsers that are signed in to this account.">
              <table className="set-table">
                <tbody>
                  {sessions.map((s, i) => (
                    <tr key={i}>
                      <td>{browserName(s.device)}</td>
                      <td>{s.current ? "This device" : `Last seen ${day(s.last_seen_at)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {sessions.length > 1 && (
                <div className="set-form">
                  <Row
                    action={devices}
                    label="Sign out other devices"
                    onClick={() =>
                      devices.run(async () => {
                        const r = await postJson("/api/account/sessions", {}, "DELETE");
                        if (!r.ok) return fail(r, "Could not sign out.");
                        setSessions((all) => all.filter((s) => s.current));
                        return null;
                      }, "Done.")
                    }
                  />
                </div>
              )}

              </Section>

              <Section id="delete" title="Delete account" note="Removes the account, its keys and saved projects.">
              {!confirmDelete ? (
                <div className="set-form">
                  <p className="api-note">This cannot be undone.</p>
                  <div className="set-row">
                    <button className="btn danger" onClick={() => setConfirmDelete(true)}>
                      Delete account
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  className="set-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    del.run(async () => {
                      const r = await postJson("/api/account", { password: f.get("password") }, "DELETE");
                      if (!r.ok) return fail(r, "Could not delete.");
                      window.location.assign("/login");
                      return null;
                    }, "Deleted.");
                  }}
                >
                  <label>
                    Password
                    <input name="password" type="password" autoComplete="current-password" required autoFocus />
                  </label>
                  <div className="set-row">
                    <button className="btn danger" disabled={del.busy}>
                      Delete for good
                    </button>
                    <button type="button" className="link" onClick={() => setConfirmDelete(false)}>
                      Keep my account
                    </button>
                  </div>
                  <ErrorLine text={del.error} />
                </form>
              )}
              </Section>
            </div>
          )}
          </div>
        </div>
      </main>
    </>
  );
}

const SECTIONS: [string, string][] = [
  ["profile", "Profile"],
  ["password", "Password"],
  ["defaults", "Report defaults"],
  ["keys", "API keys"],
  ["devices", "Devices"],
  ["delete", "Delete account"],
];

/** One settings topic: title and one line on the left, its form on the right. */
function Section({ id, title, note, children }: { id: string; title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="set-section" id={id}>
      <div className="set-head">
        <h2>{title}</h2>
        <p>{note}</p>
      </div>
      <div className="set-body">{children}</div>
    </section>
  );
}

function Row({ action, label, onClick }: { action: ReturnType<typeof useAction>; label: string; onClick?: () => void }) {
  return (
    <>
      <div className="set-row">
        <button className={onClick ? "btn" : "btn primary"} disabled={action.busy} type={onClick ? "button" : "submit"} onClick={onClick}>
          {label}
        </button>
        {action.note && !action.error && <span className="set-note">{action.note}</span>}
      </div>
      <ErrorLine text={action.error} />
    </>
  );
}
