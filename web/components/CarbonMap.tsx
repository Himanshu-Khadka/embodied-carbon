"use client";

import { useState } from "react";
import { families as familyTotals, type Part, parts as partTotals } from "@/lib/carbon";
import { FAMILIES, familyColor, familyOf } from "@/lib/families";
import { fmt } from "@/lib/format";
import type { Report, Status } from "@/lib/types";

/** What the reader points at or pinned: a part, a material family, both, or one BoQ row. */
export interface Focus {
  part?: string;
  family?: string;
  row?: number;
}

export function matches(r: Report, i: number, f: Focus | null): boolean {
  if (!f) return true;
  if (f.row != null) return f.row === i;
  const row = r.boq[i];
  return (!f.part || row.category === f.part) && (!f.family || familyOf(row.material).id === f.family);
}

const STATUS: Status[] = ["measured", "inferred", "assumed"];
const STATUS_COLOR: Record<Status, string> = {
  measured: "var(--color-success)",
  inferred: "var(--color-info)",
  assumed: "var(--color-warning)",
};

interface Props {
  report: Report;
  kg: number[];
  total: number;
  area: number;
  hover: Focus | null;
  pin: Focus | null;
  onHover: (f: Focus | null) => void;
  onPin: (f: Focus | null) => void;
  onShowRows: () => void;
}

export function CarbonMap({ report: R, kg, total, area, hover, pin, onHover, onPin, onShowRows }: Props) {
  const [view, setView] = useState<"part" | "material">("part");
  const [tip, setTip] = useState<{ x: number; y: number; label: string; sub: string; kg: number; color: string } | null>(
    null,
  );
  const active = hover ?? pin;
  const partRows = partTotals(R, kg);
  const famRows = familyTotals(R, kg);
  // material view: one bar per family, one segment
  const rows: Part[] =
    view === "part"
      ? partRows
      : famRows.map((f) => ({ name: f.family.label, kg: f.kg, rows: f.rows, segments: [{ family: f.family, kg: f.kg, rows: f.rows }] }));
  const max = Math.max(...rows.map((p) => p.kg), 1);
  const legend = FAMILIES.map((f) => ({ f, kg: famRows.find((x) => x.family.id === f.id)?.kg ?? 0 })).filter((x) => x.kg > 0);

  const segFocus = (p: Part, famId: string): Focus => (view === "part" ? { part: p.name, family: famId } : { family: famId });
  const rowFocus = (p: Part): Focus => (view === "part" ? { part: p.name } : { family: p.segments[0].family.id });
  const lit = (p: Part, famId: string) =>
    !!active && (active.row != null ? p.segments.find((s) => s.family.id === famId)!.rows.includes(active.row) : matchesSeg(active, view === "part" ? p.name : undefined, famId));
  const same = (a: Focus | null, b: Focus) => !!a && a.part === b.part && a.family === b.family && a.row == null;

  const showTip = (e: React.PointerEvent | React.FocusEvent, label: string, sub: string, value: number, color: string) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = "clientX" in e ? e.clientX : rect.left + rect.width / 2;
    setTip({ x: Math.min(x + 12, window.innerWidth - 270), y: rect.top - 8, label, sub, kg: value, color });
  };

  return (
    <section className="section" aria-labelledby="map-h">
      <header>
        <div>
          <h2 id="map-h">Where the carbon is</h2>
          <p className="sub">
            {view === "part" ? "Each part of the house, split by what it is made of." : "Each material family across the whole house."}{" "}
            Point at a bar for details; click to pin it and filter the materials list.
          </p>
        </div>
        <div className="seg" role="group" aria-label="Group bars by">
          <button aria-pressed={view === "part"} onClick={() => setView("part")}>
            By building part
          </button>
          <button aria-pressed={view === "material"} onClick={() => setView("material")}>
            By material
          </button>
        </div>
      </header>

      <div className="viz">
        <div>
          {view === "part" && (
            <div className="legend" role="group" aria-label="Material families">
              {legend.map(({ f, kg: v }) => (
                <button
                  key={f.id}
                  aria-pressed={same(pin, { family: f.id })}
                  onPointerEnter={() => onHover({ family: f.id })}
                  onPointerLeave={() => onHover(null)}
                  onFocus={() => onHover({ family: f.id })}
                  onBlur={() => onHover(null)}
                  onClick={() => onPin(same(pin, { family: f.id }) ? null : { family: f.id })}
                >
                  <span className="key">
                    <i className={f.slot ? "" : "hatch"} style={{ background: familyColor(f) }} />
                    {f.label}
                  </span>
                  <span className="kg">{fmt(v)}</span>
                </button>
              ))}
            </div>
          )}

          <div className={`bars${active ? " dim" : ""}`} onPointerLeave={() => { onHover(null); setTip(null); }}>
            {rows.map((p) => {
              const rf = rowFocus(p);
              return (
                <div
                  key={p.name}
                  className={`barrow${same(pin, rf) ? " pinned" : ""}${same(hover, rf) ? " on" : ""}`}
                  onClick={() => onPin(same(pin, rf) ? null : rf)}
                >
                  <button
                    className="name btn quiet"
                    style={{ justifyContent: "flex-start", padding: 0, minHeight: 28, color: "var(--color-text)" }}
                    title={p.name}
                    onPointerEnter={() => onHover(rf)}
                    onFocus={() => onHover(rf)}
                    onBlur={() => onHover(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPin(same(pin, rf) ? null : rf);
                    }}
                  >
                    {p.name}
                  </button>
                  <div className="track" style={{ width: `${(100 * p.kg) / max}%` }}>
                    {p.segments.map((s) => {
                      const sf = segFocus(p, s.family.id);
                      return (
                        <button
                          key={s.family.id}
                          className={`segm${lit(p, s.family.id) ? " hit" : ""}${s.family.slot ? "" : " hatch"}`}
                          style={{ flex: `${Math.max(s.kg, 0)} 0 0`, background: familyColor(s.family) }}
                          aria-label={`${p.name}, ${s.family.label}: ${fmt(s.kg)} kgCO2e`}
                          onPointerEnter={() => onHover(sf)}
                          onPointerMove={(e) => showTip(e, s.family.label, view === "part" ? p.name : "whole house", s.kg, familyColor(s.family))}
                          onPointerLeave={() => setTip(null)}
                          onFocus={(e) => {
                            onHover(sf);
                            showTip(e, s.family.label, p.name, s.kg, familyColor(s.family));
                          }}
                          onBlur={() => {
                            onHover(null);
                            setTip(null);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onPin(same(pin, sf) ? null : sf);
                          }}
                        />
                      );
                    })}
                  </div>
                  <div className="val num">
                    {fmt(p.kg)}
                    <small>{fmt((100 * p.kg) / (total || 1), 1)}%</small>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <Detail
          report={R}
          kg={kg}
          total={total}
          area={area}
          focus={active ?? { part: partRows[0]?.name }}
          pinned={!!pin && !hover}
          onClear={() => onPin(null)}
          onShowRows={() => {
            if (!pin && active) onPin(active);
            onShowRows();
          }}
        />
      </div>

      {tip && (
        <div className="tip" style={{ left: tip.x, top: tip.y, transform: "translateY(-100%)" }} role="presentation">
          <b>{fmt(tip.kg)} kgCO2e</b>
          <span>
            <i style={{ background: tip.color }} />
            {tip.label} · {tip.sub}
          </span>
        </div>
      )}
    </section>
  );
}

function matchesSeg(f: Focus, part: string | undefined, famId: string) {
  return (!f.part || f.part === part) && (!f.family || f.family === famId);
}

function Detail(props: {
  report: Report;
  kg: number[];
  total: number;
  area: number;
  focus: Focus;
  pinned: boolean;
  onClear: () => void;
  onShowRows: () => void;
}) {
  const { report: R, kg, total, area, focus, pinned } = props;
  const idx = R.boq.map((_, i) => i).filter((i) => matches(R, i, focus));
  const sum = idx.reduce((a, i) => a + kg[i], 0);
  const fam = focus.family ? FAMILIES.find((f) => f.id === focus.family) : undefined;
  const row = focus.row != null ? R.boq[focus.row] : undefined;
  const title = row ? row.item : [focus.part, fam?.label].filter(Boolean).join(" · ") || "Whole house";
  const crumb = row ? `${row.category} · ${familyOf(row.material).label}` : focus.part && fam ? "Part × material" : focus.part ? "Building part" : "Material family";
  const byStatus = STATUS.map((s) => ({ s, kg: idx.filter((i) => R.boq[i].status === s).reduce((a, i) => a + kg[i], 0) }));
  const sheets = [...new Set(idx.flatMap((i) => (R.boq[i].sheets ?? "").split(", ").filter(Boolean)))];
  const top = [...idx].sort((a, b) => kg[b] - kg[a]).slice(0, 6);

  // the other dimension: a part shows its materials, a material shows its parts
  const split = new Map<string, number>();
  if (!row && !(focus.part && focus.family))
    for (const i of idx) {
      const key = focus.part ? familyOf(R.boq[i].material).label : R.boq[i].category;
      split.set(key, (split.get(key) ?? 0) + kg[i]);
    }
  const splitRows = [...split.entries()].sort((a, b) => b[1] - a[1]);

  return (
    <aside className="detail" aria-live="polite" aria-label="Details">
      <div className="crumb">
        <span>{crumb}</span>
        <span>{pinned ? "Pinned" : ""}</span>
      </div>
      <h3>{title}</h3>
      <div className="figure num">
        {fmt(sum)} <small>kgCO2e</small>
      </div>
      <dl>
        <dt>Share of house</dt>
        <dd className="num">{fmt((100 * sum) / (total || 1), 1)}%</dd>
        {area > 0 && (
          <>
            <dt>Per m² of floor</dt>
            <dd className="num">{fmt(sum / area, 1)}</dd>
          </>
        )}
        <dt>Materials list rows</dt>
        <dd className="num">{idx.length}</dd>
        {row && (
          <>
            <dt>Quantity</dt>
            <dd className="num">
              {fmt(row.qty, 2)} {row.unit}
            </dd>
          </>
        )}
      </dl>

      <div className="split" aria-hidden>
        {byStatus.map(({ s, kg: v }) => v > 0 && <span key={s} style={{ flex: `${v} 0 0`, background: STATUS_COLOR[s] }} />)}
      </div>
      <div className="muted" style={{ fontSize: "var(--text-xs)", display: "flex", gap: "var(--space-3)", flexWrap: "wrap" }}>
        {byStatus.filter(({ kg: v }) => v > 0).map(({ s, kg: v }) => (
          <span key={s} className="key">
            <i style={{ background: STATUS_COLOR[s] }} />
            {s} {fmt((100 * v) / (sum || 1))}%
          </span>
        ))}
      </div>

      {splitRows.length > 1 && (
        <>
          <h4>{focus.part ? "Made of" : "Found in"}</h4>
          <ol>
            {splitRows.map(([k, v]) => (
              <li key={k}>
                <span className="what">
                  <div>{k}</div>
                </span>
                <span className="num">{fmt(v)}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      {!row && (
        <>
          <h4>Biggest rows</h4>
          <ol>
            {top.map((i) => (
              <li key={i}>
                <span className="what">
                  <div title={R.boq[i].item}>{R.boq[i].item}</div>
                  <span className="q num">
                    {fmt(R.boq[i].qty, 1)} {R.boq[i].unit} · {R.boq[i].assembly}
                  </span>
                </span>
                <span className="num">{fmt(kg[i])}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      {row?.factor && (
        <>
          <h4>Carbon factor</h4>
          <p className="muted" style={{ fontSize: "var(--text-xs)" }}>{row.factor}</p>
        </>
      )}
      {sheets.length > 0 && (
        <>
          <h4>Read from sheets</h4>
          <p className="code" style={{ fontSize: "var(--text-xs)" }}>{sheets.join("  ")}</p>
        </>
      )}

      <div className="foot">
        {!row && (
          <button className="btn" onClick={props.onShowRows}>
            Show {idx.length} rows below
          </button>
        )}
        {pinned && (
          <button className="btn quiet" onClick={props.onClear}>
            Unpin
          </button>
        )}
      </div>
    </aside>
  );
}
