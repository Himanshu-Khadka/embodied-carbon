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
  onCompare?: (a: string, b: string) => void;
  accounts?: boolean; // projects are saved only with accounts
  onList?: () => void; // open the material list (no drawing set)
}

export function Start({ stage, onFile, projects = [], onOpen, onDelete, onCompare, accounts = false, onList }: Props) {
  const [over, setOver] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]); // two projects to compare, oldest pick first
  const choose = (id: string, on: boolean) => setChosen((c) => (on ? [...c.filter((x) => x !== id), id].slice(-2) : c.filter((x) => x !== id)));
  const input = useRef<HTMLInputElement>(null);
  const busy = stage.kind === "uploading" || stage.kind === "reading";

  const first = projects.length === 0; // first visit: say what the report gives
  return (
    <div className="start">
      <h1>New report</h1>
      <p className="lead">Upload one PDF with the architectural and structural sheets, or the BIM model as an IFC file. Vector sets read best; scanned sets are read off the picture.</p>
      <div
        className={`drop${over ? " over" : ""}${stage.kind === "error" ? " failed" : ""}`}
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
          accept="application/pdf,.pdf,.ifc"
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
      {accounts && (
        <p className="kept-note">Your PDF is kept with the project, so each number can open the page it came from. Deleting the project deletes the PDF.</p>
      )}
      {onList && (
        <p className="or-list">
          No drawing set?{" "}
          <button className="link" disabled={busy} onClick={onList}>
            Enter a material list
          </button>{" "}
          for a deck, slab, fence, garage, addition or renovation.
        </p>
      )}

      {accounts && (
        <section className="saved">
          <div className="saved-head">
            <h2>
              Saved projects {projects.length > 0 && <span className="count">{projects.length}</span>}
            </h2>
            {projects.length > 1 && onCompare && (
              <span className="saved-actions">
                <span className="muted small">{chosen.length < 2 ? `Tick two to compare (${chosen.length} of 2)` : "Ready to compare"}</span>
                <button className="btn" disabled={chosen.length < 2 || busy} onClick={() => onCompare(chosen[0], chosen[1])}>
                  Compare
                </button>
              </span>
            )}
          </div>
          {projects.length === 0 ? (
            <p className="empty-state">No projects yet. Each drawing set you read is saved here, so it opens again without a new upload.</p>
          ) : (
            <table className="plain projects">
              <thead>
                <tr>
                  {projects.length > 1 && onCompare && <th style={{ width: 32 }} />}
                  <th>Project</th>
                  <th>Read</th>
                  <th className="r">A1–A3, t CO₂e</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {projects.map((p) => (
                  <tr key={p.id}>
                    {projects.length > 1 && onCompare && (
                      <td>
                        <input type="checkbox" aria-label={`Compare ${p.name}`} checked={chosen.includes(p.id)} onChange={(e) => choose(p.id, e.target.checked)} />
                      </td>
                    )}
                    <td>
                      <button className="row-open" disabled={busy} onClick={() => onOpen?.(p.id)}>
                        {p.name}
                      </button>
                    </td>
                    <td className="muted">{new Date(p.created_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}</td>
                    <td className="r num">{p.total_kg == null ? "–" : (p.total_kg / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}</td>
                    <td className="r">
                      <button className="link quiet-link" disabled={busy} onClick={() => onDelete?.(p.id)}>
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {first && (
        <section className="saved">
          <h2>What the report gives</h2>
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
        </section>
      )}
    </div>
  );
}

function Idle({ stage, pick }: { stage: Stage; pick: () => void }) {
  return (
    <>
      <svg className="drop-icon" width="36" height="44" viewBox="0 0 36 44" aria-hidden>
        <path d="M1 1h24l10 10v32H1z" fill="var(--paper)" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M25 1v10h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M8 24h20M8 29h20M8 34h12" stroke="currentColor" strokeWidth="1.5" opacity="0.5" />
      </svg>
      <p className="drop-line">Drop the drawing set or model here</p>
      <p>
        <button className="btn primary" onClick={pick}>
          Choose file
        </button>
      </p>
      <p className="muted small">One PDF or IFC file, up to 150 MB</p>
      {stage.kind === "error" && (
        <p className="error" role="alert">
          {stage.message}
        </p>
      )}
    </>
  );
}
