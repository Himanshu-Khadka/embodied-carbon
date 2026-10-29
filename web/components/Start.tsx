"use client";

import { useEffect, useRef, useState } from "react";

export type Stage =
  | { kind: "idle" }
  | { kind: "uploading"; file: string; size: number; fraction: number }
  | { kind: "reading"; file: string; size: number; since: number }
  | { kind: "error"; message: string };

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function Start({ stage, onFile }: { stage: Stage; onFile: (f: File) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = stage.kind === "uploading" || stage.kind === "reading";

  return (
    <div className="start">
      <p className="eyebrow">Embodied carbon report</p>
      <h1>Upload a drawing set</h1>
      <p className="lead">One vector PDF. Quantities and A1–A3 carbon come back in under a minute.</p>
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
      <p>
        Drop the PDF here or{" "}
        <button className="link" onClick={pick}>
          choose a file
        </button>
      </p>
      <p className="muted small">Up to 150 MB</p>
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
    <div aria-live="polite" className="working">
      <p>
        <b>{uploading ? `Uploading ${Math.round(stage.fraction * 100)}%` : `Reading drawings · ${secs} s`}</b>
      </p>
      <div className={`progress${uploading ? "" : " busy"}`}>
        <span style={uploading ? { width: `${stage.fraction * 100}%` } : undefined} />
      </div>
      <p className="muted small">
        {stage.file}
        {stage.size > 0 && ` · ${mb(stage.size)}`}
        {!uploading && secs > 60 && " · big sets take a few minutes"}
      </p>
    </div>
  );
}
