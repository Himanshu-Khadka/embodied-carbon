"use client";

import { useEffect, useState } from "react";
import { Results } from "@/components/Results";
import type { Report } from "@/lib/types";

export default function Home() {
  const [samples, setSamples] = useState<string[]>([]);
  const [sample, setSample] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [loads, setLoads] = useState(0); // new key per load resets edits

  useEffect(() => {
    fetch("/api/samples")
      .then((r) => (r.ok ? r.json() : []))
      .then(setSamples)
      .catch(() => setSamples([]));
  }, []);

  async function load(request: Promise<Response>, label: string) {
    setStatus(`Reading ${label}…`);
    setError("");
    try {
      const res = await request;
      const data = await res.json().catch(() => ({ detail: res.statusText }));
      if (!res.ok) throw new Error(data.detail || res.statusText);
      setReport(data);
      setLoads((n) => n + 1);
      setStatus(data.cached ? "Loaded from cache" : "Read from the drawings");
    } catch (e) {
      setStatus("");
      setReport(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function pickSample(name: string) {
    setSample(name);
    if (name) load(fetch(`/api/samples/${encodeURIComponent(name)}`), name);
  }

  function upload(file: File | undefined) {
    if (!file) return;
    const body = new FormData();
    body.append("file", file);
    load(fetch("/api/takeoff", { method: "POST", body }), file.name);
  }

  return (
    <>
      <header>
        <h1>Embodied carbon takeoff</h1>
        <div className="pick">
          {samples.length > 0 && (
            <>
              <select value={sample} onChange={(e) => pickSample(e.target.value)}>
                <option value="">Pick a CMHC drawing set…</option>
                {samples.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <span className="muted">or</span>
            </>
          )}
          <input type="file" accept="application/pdf" onChange={(e) => upload(e.target.files?.[0])} />
        </div>
        <span className="muted">{status}</span>
      </header>
      <main>
        {error ? (
          <p className="error">{error}</p>
        ) : report ? (
          <Results key={loads} report={report} />
        ) : (
          <p className="empty">
            Pick a drawing set or upload a vector PDF. A new set takes about 20 seconds; a set seen before opens at
            once.
          </p>
        )}
      </main>
    </>
  );
}
