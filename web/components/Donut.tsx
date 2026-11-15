"use client";

import { fmt } from "@/lib/format";

export interface Slice {
  key: string;
  label: string;
  value: number;
  color: string;
}

interface Props {
  title: string;
  slices: Slice[];
  centre: { value: string; unit: string; label?: string };
  active?: string; // key of the lit slice
  onHover: (key: string | null) => void;
  onPick: (key: string) => void;
}

const R = 92; // outer radius
const W = 34; // ring width
const GAP = 0.012; // radians between slices

function arc(a0: number, a1: number, r0: number, r1: number): string {
  // a whole ring (one slice): an arc back to its own start draws nothing, so draw two halves
  if (a1 - a0 >= 2 * Math.PI - 1e-6) return arc(a0, a0 + Math.PI, r0, r1) + " " + arc(a0 + Math.PI - 0.02, a0 + 2 * Math.PI + 0.02, r0, r1);
  const p = (r: number, a: number) => `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r1, a0)} A${r1} ${r1} 0 ${big} 1 ${p(r1, a1)} L${p(r0, a1)} A${r0} ${r0} 0 ${big} 0 ${p(r0, a0)} Z`;
}

export function Donut({ title, slices, centre, active, onHover, onPick }: Props) {
  const total = slices.reduce((a, s) => a + Math.max(s.value, 0), 0) || 1;
  let a = 0;
  const shapes = slices.map((s) => {
    const span = (2 * Math.PI * Math.max(s.value, 0)) / total;
    const a0 = a + (slices.length > 1 ? GAP / 2 : 0);
    const a1 = a + span - (slices.length > 1 ? GAP / 2 : 0);
    a += span;
    const mid = (a0 + a1) / 2;
    return { s, a0, a1, mid, span };
  });

  return (
    <figure className="donut">
      <figcaption>{title}</figcaption>
      <div className="donut-body">
        <svg viewBox="-110 -110 220 220" role="img" aria-label={`${title}: ${slices.map((s) => `${s.label} ${fmt((100 * s.value) / total)}%`).join(", ")}`}>
          {shapes.map(({ s, a0, a1, mid, span }) => {
            const lit = active === s.key;
            const out = lit ? 5 : 0;
            const pct = (100 * s.value) / total;
            const lr = R - W / 2;
            return (
              <g
                key={s.key}
                className={`slice${active && !lit ? " dim" : ""}`}
                transform={`translate(${(out * Math.sin(mid)).toFixed(2)} ${(-out * Math.cos(mid)).toFixed(2)})`}
                onPointerEnter={() => onHover(s.key)}
                onPointerLeave={() => onHover(null)}
                onClick={() => onPick(s.key)}
              >
                <path d={arc(a0, Math.max(a1, a0 + 0.001), R - W, R)} style={{ fill: s.color }} />
                {span > 0.35 && (
                  <text x={lr * Math.sin(mid)} y={-lr * Math.cos(mid)} className={`slice-label${/-[12]\)$/.test(s.color) ? " dark" : ""}`} dominantBaseline="central" textAnchor="middle">
                    {fmt(pct)}%
                  </text>
                )}
              </g>
            );
          })}
          <text className="centre-value" y={centre.label ? -4 : 0} textAnchor="middle" dominantBaseline="central">
            {centre.value}
          </text>
          <text className="centre-unit" y={centre.label ? 14 : 16} textAnchor="middle" dominantBaseline="central">
            {centre.unit}
          </text>
          {centre.label && (
            <text className="centre-label" y={-22} textAnchor="middle" dominantBaseline="central">
              {centre.label.length > 20 ? `${centre.label.slice(0, 19)}…` : centre.label}
            </text>
          )}
        </svg>
        <ul className="donut-legend">
          {slices.map((s) => (
            <li key={s.key}>
              <button
                className={active === s.key ? "on" : ""}
                onPointerEnter={() => onHover(s.key)}
                onPointerLeave={() => onHover(null)}
                onFocus={() => onHover(s.key)}
                onBlur={() => onHover(null)}
                onClick={() => onPick(s.key)}
              >
                <i style={{ background: s.color }} />
                <span>{s.label}</span>
                <span className="pct">{fmt((100 * s.value) / total)}%</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </figure>
  );
}
