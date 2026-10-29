"use client";

import { useEffect, useRef, useState } from "react";

export type Stage =
  | { kind: "idle" }
  | { kind: "uploading"; file: string; size: number; fraction: number }
  | { kind: "reading"; file: string; size: number; since: number }
  | { kind: "error"; message: string };

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// What the engine does with a set, in order. Shown as a list, not as fake progress:
// the engine answers once, so we only know elapsed time.
const ENGINE_STEPS = [
  "Index the sheets from each title block",
  "Measure walls, slabs, roofs and openings on the plans",
  "Read the assembly layers and schedules",
  "Price every material with its EPD (A1–A3)",
];

export function Start({ stage, onFile }: { stage: Stage; onFile: (f: File) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = stage.kind === "uploading" || stage.kind === "reading";

  return (
    <div className="start">
      <div>
        <h1>Embodied carbon from a drawing set</h1>
        <p className="lead">
          Upload the vector PDF a builder hands over. You get a bill of materials with quantities, the
          kgCO2e of each part of the house, and the swaps that cut it most.
        </p>
        <ol className="steps">
          {ENGINE_STEPS.map((s, i) => (
            <li key={s}>
              <span className="n">{i + 1}</span>
              <span>{s}</span>
            </li>
          ))}
        </ol>
        <p className="muted" style={{ marginTop: "var(--space-4)" }}>
          Anything the drawings don&apos;t show is listed in a gap report and marked as assumed, never hidden.
        </p>
      </div>

      <div
        className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f && !busy) onFile(f);
        }}
      >
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onFile(f);
          }}
        />
        {busy ? <Working stage={stage} /> : <Idle stage={stage} pick={() => input.current?.click()} />}
      </div>
    </div>
  );
}

function Idle({ stage, pick }: { stage: Stage; pick: () => void }) {
  return (
    <>
      <h2>Drop a drawing set here</h2>
      <p className="muted">One PDF with plans, sections and schedules. Vector PDFs work best; up to 150 MB.</p>
      <div className="actions">
        <button className="btn primary" onClick={pick}>
          Choose PDF
        </button>
        <span className="muted">A new set takes 20–40 seconds. A set read before opens at once.</span>
      </div>
      {stage.kind === "error" && (
        <p className="error" role="alert">
          {stage.message}
        </p>
      )}
    </>
  );
}

function Working({ stage }: { stage: Stage }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  if (stage.kind !== "uploading" && stage.kind !== "reading") return null;
  const uploading = stage.kind === "uploading";
  const secs = stage.kind === "reading" ? Math.max(0, Math.round((now - stage.since) / 1000)) : 0;

  return (
    <div aria-live="polite">
      <p className="muted">
        {stage.file}
        {stage.size > 0 && ` · ${mb(stage.size)}`}
      </p>
      <h2 style={{ margin: "var(--space-2) 0 var(--space-4)" }}>
        {uploading ? `Uploading ${Math.round(stage.fraction * 100)}%` : `Reading the drawings · ${secs} s`}
      </h2>
      <div className={`progress${uploading ? "" : " busy"}`}>
        <span style={uploading ? { width: `${stage.fraction * 100}%` } : undefined} />
      </div>
      <ul className="phases" style={{ marginTop: "var(--space-4)" }}>
        <li className={uploading ? "now" : "done"}>
          <span className="mark">{uploading ? "›" : "✓"}</span>Upload
        </li>
        <li className={uploading ? "" : "now"}>
          <span className="mark">{uploading ? "" : "›"}</span>Measure and price
          {!uploading && secs > 60 && <span className="muted"> · big sets can take a few minutes</span>}
        </li>
        <li>
          <span className="mark" />
          Show results
        </li>
      </ul>
    </div>
  );
}
