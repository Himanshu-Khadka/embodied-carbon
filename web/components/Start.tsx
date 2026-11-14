"use client";

import { useRef, useState } from "react";

export type Stage =
  | { kind: "idle" }
  | { kind: "uploading"; file: string; size: number; fraction: number }
  | { kind: "reading"; file: string; size: number; since: number }
  | { kind: "error"; message: string };

export interface SavedProject {
  id: string;
  name: string;
  total_kg: number | null;
  created_at: string;
}

interface Props {
  stage: Stage;
  onFile: (f: File) => void;
  projects?: SavedProject[];
  onOpen?: (id: string) => void;
  onDelete?: (id: string) => void;
}

export function Start({ stage, onFile, projects = [], onOpen, onDelete }: Props) {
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
      {projects.length > 0 && (
        <section className="saved">
          <h2>Saved projects</h2>
          <table className="set-table">
            <thead>
              <tr>
                <th>Drawing set</th>
                <th>Read</th>
                <th className="num">A1–A3, t CO₂e</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id}>
                  <td>
                    <button className="link" disabled={busy} onClick={() => onOpen?.(p.id)}>
                      {p.name}
                    </button>
                  </td>
                  <td>{new Date(p.created_at).toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" })}</td>
                  <td className="num">{p.total_kg == null ? "–" : (p.total_kg / 1000).toLocaleString("en-CA", { maximumFractionDigits: 1 })}</td>
                  <td className="num">
                    <button className="link quiet-link" disabled={busy} onClick={() => onDelete?.(p.id)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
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
