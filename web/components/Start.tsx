"use client";

import { useRef, useState } from "react";
import type { Engine } from "@/lib/types";

export type Stage =
  | { kind: "idle" }
  | { kind: "uploading"; file: string; size: number; fraction: number }
  | { kind: "reading"; file: string; size: number; since: number }
  | { kind: "error"; message: string };

interface Props {
  stage: Stage;
  onFile: (f: File) => void;
  engine: Engine;
  onEngine: (e: Engine) => void;
}

export function Start({ stage, onFile, engine, onEngine }: Props) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = stage.kind === "uploading" || stage.kind === "reading";

  return (
    <div className="start">
      <p className="eyebrow">Embodied carbon report</p>
      <h1>Upload a drawing set</h1>
      <p className="lead">One vector PDF. You get the bill of materials and its A1–A3 carbon.</p>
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
        <Idle stage={stage} pick={() => input.current?.click()} />
      </div>
      <div className="engine" role="radiogroup" aria-label="How to read the drawings">
        <span className="muted">Read with</span>
        {(
          [
            ["rules", "Drawing rules", "free"],
            ["api", "Rules + AI", "a few cents a set"],
          ] as const
        ).map(([id, label, cost]) => (
          <button key={id} role="radio" aria-checked={engine === id} disabled={busy} onClick={() => onEngine(id)}>
            {label} <span className="muted">· {cost}</span>
          </button>
        ))}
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
