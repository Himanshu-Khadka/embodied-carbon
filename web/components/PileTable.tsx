"use client";

import { fmt } from "@/lib/format";
import { type PileEdits, pipeChoices, sized } from "@/lib/piles";
import type { PileSizes, PileType, Report } from "@/lib/types";
import { pagesNamed } from "@/lib/source";
import { CommitInput } from "./CommitInput";
import { PageLinks } from "./SourcePage";

// Screw piles by type. Each size can be changed; a size the drawings don't give is marked.

function where(t: PileType, keys: (keyof PileSizes)[]): string {
  const srcs = [...new Set(keys.map((k) => t.from[k] ?? "assumed"))];
  if (srcs.includes("assumed")) return "Not on the drawings. Change it to match the pile design.";
  if (srcs.includes("entered")) return "You changed this.";
  return srcs.map((s) => (s === "profile" ? "From the builder profile" : s === "drawings" ? "From the drawings" : `From ${s} of the drawings`)).join("; ") + ".";
}

function Cell({ t, keys, children }: { t: PileType; keys: (keyof PileSizes)[]; children: React.ReactNode }) {
  const assumed = keys.some((k) => (t.from[k] ?? "assumed") === "assumed");
  return (
    <td className={`num tip ${assumed ? "pile-assumed" : ""}`} data-tip={where(t, keys)}>
      {children}
    </td>
  );
}

const NAMES: [keyof PileSizes, string][] = [
  ["od_mm", "pipe"],
  ["length_m", "length"],
  ["helices", "helices"],
  ["helix_mm", "helix"],
];

function openSizes(t: PileType) {
  const open = NAMES.filter(([k]) => (t.from[k] ?? "assumed") === "assumed").map(([, n]) => n);
  const mine = NAMES.filter(([k]) => t.from[k] === "entered").map(([, n]) => n);
  if (open.length) return <span className="st assumed">{open.join(", ")} assumed</span>;
  if (mine.length) return <span className="muted">{mine.join(", ")} changed</span>;
  return <span className="muted">all from drawings</span>;
}

export function PileTable({
  report: R,
  edits,
  kg,
  onEdit,
  onPage,
}: {
  report: Report;
  edits: PileEdits;
  kg: number[];
  onEdit: (id: string, sizes: Partial<PileSizes>) => void;
  onPage?: (page: number) => void; // show a page of the drawing set
}) {
  const types = (R.piles ?? []).map((t) => sized(t, edits));
  if (!types.length) return null;
  const num = (id: string, key: keyof PileSizes, min: number, max: number, whole = false) => (v: string) => {
    const n = whole ? parseInt(v, 10) : parseFloat(v);
    if (n >= min && n <= max) onEdit(id, { [key]: n });
  };
  const changed = Object.keys(edits).length > 0;
  return (
    <section id="piles" style={{ scrollMarginTop: 24 }}>
      <h2>Screw piles</h2>
      <table className="plain piles">
        <thead>
          <tr>
            <th>Type</th>
            <th className="r">Piles</th>
            <th>Pipe (mm)</th>
            <th className="r">Length (m)</th>
            <th className="r">Helices</th>
            <th className="r">Helix (mm)</th>
            <th className="r">Steel each (kg)</th>
            <th className="r">kgCO₂e</th>
            <th>Sizes</th>
          </tr>
        </thead>
        <tbody>
          {types.map((t) => (
            <tr key={t.id}>
              <td>
                <b>{t.id}</b> <span className="muted small">{t.label}</span>
              </td>
              <td className="r num">{t.count}</td>
              <Cell t={t} keys={["od_mm", "wall_mm"]}>
                <select
                  className="inline"
                  aria-label={`${t.id} pipe size`}
                  value={`${t.od_mm}x${t.wall_mm}`}
                  onChange={(e) => {
                    const [od, wall] = e.target.value.split("x").map(Number);
                    onEdit(t.id, { od_mm: od, wall_mm: wall });
                  }}
                >
                  {pipeChoices(t).map(([d, w]) => (
                    <option key={`${d}x${w}`} value={`${d}x${w}`}>
                      {d} × {w}
                    </option>
                  ))}
                </select>
              </Cell>
              <Cell t={t} keys={["length_m"]}>
                <CommitInput value={t.length_m} onCommit={num(t.id, "length_m", 1, 30)} className="inline" label={`${t.id} length in m`} />
              </Cell>
              <Cell t={t} keys={["helices"]}>
                <CommitInput value={t.helices} onCommit={num(t.id, "helices", 0, 6, true)} className="inline short" label={`${t.id} helices`} />
              </Cell>
              <Cell t={t} keys={["helix_mm"]}>
                <CommitInput value={t.helix_mm} onCommit={num(t.id, "helix_mm", 150, 1200)} className="inline" label={`${t.id} helix diameter in mm`} />
              </Cell>
              <td className="r num">{fmt(t.kg_each)}</td>
              <td className="r num">{t.row != null ? fmt(kg[t.row]) : "–"}</td>
              <td className="small">
                {openSizes(t)}
                {pagesNamed(t.from).map((n) => (
                  <PageLinks key={n} report={R} page={n} onPage={onPage} />
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {changed && (
        <p className="small pile-foot">
          <button className="link" onClick={() => onEdit("", {})}>
            Back to the drawings
          </button>
        </p>
      )}
    </section>
  );
}
