"use client";

import { useRef, useState } from "react";

export type Stage =
  | { kind: "idle" }
  | { kind: "uploading"; file: string; size: number; fraction: number }
  | { kind: "reading"; file: string; size: number; since: number }
  | { kind: "error"; message: string };

interface Props {
  stage: Stage;
  onFile: (f: File) => void;
}

export function Start({ stage, onFile }: Props) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = stage.kind === "uploading" || stage.kind === "reading";

  return (
    <div className="start">
      <p className="eyebrow">Embodied carbon report</p>
      <h1>Upload a drawing set</h1>
      <p className="lead">One vector PDF with the architectural and structural sheets.</p>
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
      <dl className="you-get">
        <div>
          <dt>Bill of materials</dt>
          <dd>Every row with its sheet and PDF page</dd>
        </div>
        <div>
          <dt>A1–A3 carbon</dt>
          <dd>By building element, material and floor</dd>
        </div>
        <div>
          <dt>Gaps</dt>
          <dd>What the drawings leave out, and what was assumed</dd>
        </div>
        <div>
          <dt>Edits and swaps</dt>
          <dd>Change quantities, try lower-carbon products</dd>
        </div>
      </dl>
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
