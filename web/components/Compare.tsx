"use client";

import { lifeCycle, summarize } from "@/lib/carbon";
import { dwellings } from "@/lib/dwellings";
import { ELEMENTS, elementColor, elementOf } from "@/lib/elements";
import { FAMILIES, familyColor, familyOf } from "@/lib/families";
import { fmt, signed } from "@/lib/format";
import { checkTargets, resultText, type TargetResult } from "@/lib/targets";
import type { Report } from "@/lib/types";

// Two saved projects side by side: two designs, or two versions of one design.
// Numbers are the saved readings as the engine gave them (no edits or swaps), so a
// difference is a difference in the drawings, not in what was typed afterwards.

interface Side {
  name: string;
  total: number;
  area: number;
  wholeLife: number | null;
  homes: number;
  assumed: number;
  byElement: Map<string, number>;
  byFamily: Map<string, number>;
  targets: TargetResult[];
  gaps: number;
}

export const setName = (n: string) =>
  n
    .replace(/_Drawings.*$/, "")
    .replace(/_R\d+$/, "")
    .replace(/_/g, " ");

export function side(R: Report, label?: string): Side {
  const qty = R.boq.map((r) => r.qty);
  const s = summarize(R, qty, {}, false);
  const area = R.floor_area_m2;
  const stages = lifeCycle(R, qty, s.total, area);
  const wholeLife = stages ? stages.reduce((a, x) => a + x.kg, 0) : null;
  const byElement = new Map<string, number>();
  const byFamily = new Map<string, number>();
  R.boq.forEach((row, i) => {
    const e = elementOf(row.category).id;
    byElement.set(e, (byElement.get(e) ?? 0) + s.kg[i]);
    const f = familyOf(row.material).id;
    byFamily.set(f, (byFamily.get(f) ?? 0) + s.kg[i]);
  });
  return {
    name: label || setName(R.name),
    total: s.total,
    area,
    wholeLife,
    homes: dwellings("", R.name, R.dwellings).n,
    assumed: s.byStatus.assumed,
    byElement,
    byFamily,
    targets: checkTargets(s.total, wholeLife, area),
    gaps: R.gaps.length,
  };
}

function Diff({ a, b, unit = "", lowerIsBetter = true, digits = 0 }: { a: number | null; b: number | null; unit?: string; lowerIsBetter?: boolean; digits?: number }) {
  if (a == null || b == null) return <td className="r muted">–</td>;
  const d = b - a;
  if (Math.abs(d) < 0.5 * 10 ** -digits) return <td className="r muted">same</td>;
  const cls = lowerIsBetter ? (d < 0 ? "good" : "bad") : "";
  return (
    <td className={`r num nowrap ${cls}`}>
      {signed(d, digits)}
      {unit}
      {a !== 0 && !unit && Math.abs((100 * d) / a) >= 0.5 && <span className="small muted"> {signed((100 * d) / Math.abs(a))}%</span>}
    </td>
  );
}

function Bars({ a, b, max, color }: { a: number; b: number; max: number; color: string }) {
  return (
    <td className="cmp-bars" aria-hidden>
      <i style={{ width: `${(100 * a) / (max || 1)}%`, background: color, opacity: 0.45 }} />
      <i style={{ width: `${(100 * b) / (max || 1)}%`, background: color }} />
    </td>
  );
}

export interface Meta {
  name: string; // saved project name (may be renamed)
  created_at?: string;
}

const day = (d?: string) => (d ? new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");

interface Props {
  a: Report;
  b: Report;
  meta?: [Meta, Meta];
  onOpen?: (which: 0 | 1) => void;
}

export function Compare({ a: RA, b: RB, meta, onOpen }: Props) {
  const A = side(RA, meta?.[0].name && setName(meta[0].name));
  const B = side(RB, meta?.[1].name && setName(meta[1].name));
  const pct = (x: Side) => 100 * (1 - x.assumed / (x.total || 1));
  const perHome = (x: Side) => (x.homes > 1 ? x.total / x.homes : null);
  const elements = [...ELEMENTS, { id: "other", label: "Other", parts: [] }].filter((e) => (A.byElement.get(e.id) ?? 0) + (B.byElement.get(e.id) ?? 0) > 0);
  const families = FAMILIES.filter((f) => (A.byFamily.get(f.id) ?? 0) + (B.byFamily.get(f.id) ?? 0) > 0);
  const maxEl = Math.max(...elements.map((e) => Math.max(A.byElement.get(e.id) ?? 0, B.byElement.get(e.id) ?? 0)), 1);
  const maxFam = Math.max(...families.map((f) => Math.max(A.byFamily.get(f.id) ?? 0, B.byFamily.get(f.id) ?? 0)), 1);

  const head = (
    <thead>
      <tr>
        <th />
        <th className="r">A</th>
        <th className="r">B</th>
        <th className="r">B − A</th>
      </tr>
    </thead>
  );

  return (
    <article className="sheet compare">
      <p className="eyebrow">Comparison</p>
      <h1>{A.name === B.name ? `${A.name}, two readings` : <>{A.name} <span className="muted">and</span> {B.name}</>}</h1>
      <dl className="facts cmp-names">
        <div>
          <dt>A</dt>
          <dd>
            {onOpen ? (
              <button className="row-open" onClick={() => onOpen(0)}>
                {A.name}
              </button>
            ) : (
              A.name
            )}
            <span className="muted small block">
              {[setName(RA.name) !== A.name && `${RA.name}.pdf`, meta?.[0].created_at && `read ${day(meta[0].created_at)}`].filter(Boolean).join(", ")}
            </span>
          </dd>
        </div>
        <div>
          <dt>B</dt>
          <dd>
            {onOpen ? (
              <button className="row-open" onClick={() => onOpen(1)}>
                {B.name}
              </button>
            ) : (
              B.name
            )}
            <span className="muted small block">
              {[setName(RB.name) !== B.name && `${RB.name}.pdf`, meta?.[1].created_at && `read ${day(meta[1].created_at)}`].filter(Boolean).join(", ")}
            </span>
          </dd>
        </div>
      </dl>

      <section>
        <h2>Headline</h2>
        <table className="plain cmp">
          {head}
          <tbody>
            <tr>
              <td>Embodied carbon, A1–A3 (kgCO₂e)</td>
              <td className="r num">{fmt(A.total)}</td>
              <td className="r num">{fmt(B.total)}</td>
              <Diff a={A.total} b={B.total} />
            </tr>
            <tr>
              <td>Intensity (kgCO₂e/m²)</td>
              <td className="r num">{A.area ? fmt(A.total / A.area) : "–"}</td>
              <td className="r num">{B.area ? fmt(B.total / B.area) : "–"}</td>
              <Diff a={A.area ? A.total / A.area : null} b={B.area ? B.total / B.area : null} />
            </tr>
            <tr>
              <td>Floor area (m²)</td>
              <td className="r num">{fmt(A.area)}</td>
              <td className="r num">{fmt(B.area)}</td>
              <Diff a={A.area} b={B.area} lowerIsBetter={false} />
            </tr>
            {(A.homes > 1 || B.homes > 1) && (
              <tr>
                <td>
                  <span tabIndex={0} className="tip" data-tip="Dwellings read from each set's file name. Open a project to enter a different count.">
                    Per dwelling (kgCO₂e)
                  </span>
                </td>
                <td className="r num">{perHome(A) != null ? fmt(perHome(A)!) : "–"}</td>
                <td className="r num">{perHome(B) != null ? fmt(perHome(B)!) : "–"}</td>
                <Diff a={perHome(A)} b={perHome(B)} />
              </tr>
            )}
            {(A.wholeLife != null || B.wholeLife != null) && (
              <tr>
                <td>Whole life, A1–C4 (kgCO₂e)</td>
                <td className="r num">{A.wholeLife != null ? fmt(A.wholeLife) : "–"}</td>
                <td className="r num">{B.wholeLife != null ? fmt(B.wholeLife) : "–"}</td>
                <Diff a={A.wholeLife} b={B.wholeLife} />
              </tr>
            )}
            <tr>
              <td>Read from drawings</td>
              <td className="r num">{fmt(pct(A))}%</td>
              <td className="r num">{fmt(pct(B))}%</td>
              <Diff a={pct(A)} b={pct(B)} lowerIsBetter={false} unit=" pts" />
            </tr>
            <tr>
              <td>Things not on the drawings</td>
              <td className="r num">{A.gaps}</td>
              <td className="r num">{B.gaps}</td>
              <Diff a={A.gaps} b={B.gaps} lowerIsBetter={false} />
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>By building element</h2>
        <table className="plain cmp">
          <thead>
            <tr>
              <th />
              <th className="cmp-bars-h" />
              <th className="r">A</th>
              <th className="r">B</th>
              <th className="r">B − A</th>
            </tr>
          </thead>
          <tbody>
            {elements.map((e) => (
              <tr key={e.id}>
                <td>{e.label}</td>
                <Bars a={A.byElement.get(e.id) ?? 0} b={B.byElement.get(e.id) ?? 0} max={maxEl} color={elementColor(e)} />
                <td className="r num">{fmt(A.byElement.get(e.id) ?? 0)}</td>
                <td className="r num">{fmt(B.byElement.get(e.id) ?? 0)}</td>
                <Diff a={A.byElement.get(e.id) ?? 0} b={B.byElement.get(e.id) ?? 0} />
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>By material</h2>
        <table className="plain cmp">
          <thead>
            <tr>
              <th />
              <th className="cmp-bars-h" />
              <th className="r">A</th>
              <th className="r">B</th>
              <th className="r">B − A</th>
            </tr>
          </thead>
          <tbody>
            {families.map((f) => (
              <tr key={f.id}>
                <td>{f.label}</td>
                <Bars a={A.byFamily.get(f.id) ?? 0} b={B.byFamily.get(f.id) ?? 0} max={maxFam} color={familyColor(f)} />
                <td className="r num">{fmt(A.byFamily.get(f.id) ?? 0)}</td>
                <td className="r num">{fmt(B.byFamily.get(f.id) ?? 0)}</td>
                <Diff a={A.byFamily.get(f.id) ?? 0} b={B.byFamily.get(f.id) ?? 0} />
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Pale bar A, full bar B. kgCO₂e, A1–A3.</p>
      </section>

      <section>
        <h2>City limits</h2>
        <table className="plain cmp">
          <thead>
            <tr>
              <th>Limit</th>
              <th className="r">kgCO₂e/m²</th>
              <th className="r">A</th>
              <th className="r">B</th>
            </tr>
          </thead>
          <tbody>
            {A.targets.map((ra, i) => {
              const rb = B.targets[i];
              const cell = (r: TargetResult) => (
                <td className={`r nowrap ${r.meets == null ? "muted" : r.meets ? "good" : "bad"}`}>
                  {r.value != null && <span className="num">{fmt(r.value)} </span>}
                  <span className="small">{resultText(r)}</span>
                </td>
              );
              return (
                <tr key={ra.target.id}>
                  <td>
                    <a href={ra.target.source.url} target="_blank" rel="noopener noreferrer" className="tip" data-tip={`${ra.target.source.title}, ${ra.target.source.section}.`}>
                      {ra.target.place}
                    </a>
                    <span className="muted"> {ra.target.name}</span>
                  </td>
                  <td className="r num">{ra.target.limit}</td>
                  {cell(ra)}
                  {cell(rb)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <p className="muted small">Saved readings as drawn, before any edits or swaps. Floor areas as measured.</p>
    </article>
  );
}
