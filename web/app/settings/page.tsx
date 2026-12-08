"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ErrorLine, postJson } from "@/components/AuthForm";
import { BUILD, isRegion, JURISDICTIONS, type Limit, type Prefs, readPrefs, REGIONS, ROLES } from "@/lib/prefs";
import { TopBar } from "@/components/TopBar";

// Settings: one report sheet, one section per topic, each with its own save.

interface User {
  id: string;
  email: string;
  name: string;
  plan: string;
  verified: boolean;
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
    setPrefs(readPrefs(JSON.stringify(data.prefs ?? {})));
    fetch("/api/keys").then((r) => r.json()).then((d) => setKeys(d.keys ?? [])).catch(() => {});
    fetch("/api/account/sessions").then((r) => r.json()).then((d) => setSessions(d.sessions ?? [])).catch(() => {});
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const profile = useAction();
  const password = useAction();
  const defaults = useAction();
  const build = useAction();
  const limits = useAction();
  const [ownLimits, setOwnLimits] = useState<Limit[] | null>(null); // the limits being edited; null = as saved
  const savePrefs = (action: ReturnType<typeof useAction>, next: Prefs) =>
    action.run(async () => {
      const r = await postJson("/api/account/prefs", next, "PUT");
      if (!r.ok) return fail(r, "Could not save.");
      setPrefs(next);
      setOwnLimits(null);
      return null;
    });
  const keyAct = useAction();
  const devices = useAction();
  const del = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const fail = (r: { data: Record<string, unknown> }, fallback: string) => String(r.data.detail ?? fallback);

  return (
    <>
      <TopBar place="settings" title="Settings" />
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

              <Section id="defaults" title="Report defaults" note="Filled in on every new report.">
              <form
                className="set-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const place = String(new FormData(e.currentTarget).get("jurisdiction") ?? "").trim();
                  const { jurisdiction: _old, include_assumed: _was, region: _reg, ...rest } = prefs;
                  const next: Prefs = place ? { ...rest, jurisdiction: place } : rest;
                  const region = new FormData(e.currentTarget).get("region");
                  if (isRegion(region) && region !== "CA") next.region = region;
                  if (new FormData(e.currentTarget).get("assumed")) next.include_assumed = true;
                  savePrefs(defaults, next);
                }}
              >
                <label>
                  Jurisdiction
                  <input name="jurisdiction" list="set-places" maxLength={60} defaultValue={prefs.jurisdiction ?? ""} key={prefs.jurisdiction ?? ""} placeholder="Province, state, country or city" />
                  <datalist id="set-places">
                    {JURISDICTIONS.filter(Boolean).map((j) => (
                      <option key={j} value={j} />
                    ))}
                  </datalist>
                  <span className="hint">Any place. Its limits come first on the report.</span>
                </label>
                <label>
                  Carbon factors
                  <select name="region" defaultValue={prefs.region ?? "CA"} key={prefs.region ?? "CA"}>
                    {Object.entries(REGIONS).map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <span className="hint">Whose EPD data new reports use. A material with no factor on file for the region uses the Canadian one, and the report says so.</span>
                </label>
                <label className="check">
                  <input name="assumed" type="checkbox" defaultChecked={prefs.include_assumed ?? false} key={String(prefs.include_assumed)} /> Count values that are not on the drawings
                  <span className="hint">Off: a report counts only what is drawn or what you confirmed. On: it also counts our assumed value for the rest.</span>
                </label>
                <Row action={defaults} label="Save defaults" />
              </form>

              </Section>

              <Section id="build" title="Your usual build" note="What you build when the drawings leave it open. Used on every new report in place of our assumption; the drawings win where they give a value.">
              <form
                className="set-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const num = (k: string) => (String(f.get(k) ?? "").trim() ? Number(f.get(k)) : undefined);
                  const chosen = Object.fromEntries(ROLES.map((r) => [r, String(f.get(r) ?? "")]).filter(([, v]) => v));
                  const { pile_length_m: _l, pile_helices: _h, pile_helix_mm: _d, build: _b, ...rest } = prefs;
                  const next: Prefs = { ...rest };
                  const [length, helices, helix] = [num("pile"), num("helices"), num("helix")];
                  if (length) next.pile_length_m = length;
                  if (helices) next.pile_helices = helices;
                  if (helix) next.pile_helix_mm = helix;
                  if (Object.keys(chosen).length) next.build = chosen;
                  savePrefs(build, next);
                }}
              >
                <label>
                  Screw pile length, m
                  <input name="pile" type="number" min={1} max={30} step={0.1} defaultValue={prefs.pile_length_m ?? ""} key={prefs.pile_length_m ?? "none"} placeholder="6" />
                  <span className="hint">From your piling supplier. Drawings rarely give it.</span>
                </label>
                <label>
                  Helix plates per pile
                  <input name="helices" type="number" min={1} max={4} step={1} defaultValue={prefs.pile_helices ?? ""} key={`h${prefs.pile_helices ?? ""}`} placeholder="1" />
                </label>
                <label>
                  Helix plate diameter, mm
                  <input name="helix" type="number" min={100} max={1000} step={1} defaultValue={prefs.pile_helix_mm ?? ""} key={`d${prefs.pile_helix_mm ?? ""}`} placeholder="356" />
                </label>
                {ROLES.map((role) => (
                  <label key={role}>
                    {BUILD[role].label}
                    <select name={role} defaultValue={prefs.build?.[role] ?? ""} key={prefs.build?.[role] ?? ""}>
                      <option value="">Not set</option>
                      {Object.entries(BUILD[role].options).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <Row action={build} label="Save usual build" />
              </form>

              </Section>

              <Section id="limits" title="Your limits" note="Carbon limits for a city, country or client we have none on file for. Checked on every report.">
              <form
                className="set-form set-limits"
                onSubmit={(e) => {
                  e.preventDefault();
                  const kept = (ownLimits ?? prefs.limits ?? []).filter((l) => l.place.trim() && l.limit > 0);
                  const { limits: _old, ...rest } = prefs;
                  savePrefs(limits, kept.length ? { ...rest, limits: kept } : rest);
                }}
              >
                {(ownLimits ?? prefs.limits ?? []).map((l, i, all) => {
                  const set = (change: Partial<Limit>) => setOwnLimits(all.map((x, k) => (k === i ? { ...x, ...change } : x)));
                  return (
                    <fieldset key={i}>
                      <legend>Limit {i + 1}</legend>
                      <label>
                        Place
                        <input value={l.place} maxLength={60} required onChange={(e) => set({ place: e.target.value })} placeholder="Denver, Bavaria, a client" />
                      </label>
                      <label>
                        Name
                        <input value={l.name ?? ""} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder="Optional" />
                      </label>
                      <label>
                        Stages
                        <select value={l.scope} onChange={(e) => set({ scope: e.target.value === "A1-C4" ? "A1-C4" : "A1-A3" })}>
                          <option value="A1-A3">A1–A3, materials</option>
                          <option value="A1-C4">A1–C4, whole life</option>
                        </select>
                      </label>
                      <label>
                        Limit, kgCO₂e/m²
                        <input type="number" min={1} max={5000} step={1} required value={l.limit || ""} onChange={(e) => set({ limit: Number(e.target.value) })} />
                      </label>
                      <button type="button" className="link" onClick={() => setOwnLimits(all.filter((_, k) => k !== i))}>
                        Remove
                      </button>
                    </fieldset>
                  );
                })}
                {(ownLimits ?? prefs.limits ?? []).length < 10 && (
                  <div className="set-row">
                    <button type="button" className="btn" onClick={() => setOwnLimits([...(ownLimits ?? prefs.limits ?? []), { place: "", scope: "A1-A3", limit: 0 }])}>
                      Add a limit
                    </button>
                  </div>
                )}
                <Row action={limits} label="Save limits" />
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
  ["build", "Your usual build"],
  ["limits", "Your limits"],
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
