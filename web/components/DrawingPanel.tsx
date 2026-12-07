"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fmt, signed } from "@/lib/format";
import { arrows, tidy } from "@/lib/text";
import type { ActiveSwaps, PlanWall, Report } from "@/lib/types";
import { choices, floorName, groupLength, type Picks, type WallEdits, type WallGroup, wallGroups } from "@/lib/walls";
import { kgPer, shownUnit, swapPerUnit, toShown } from "@/lib/units";
import { CommitInput } from "./CommitInput";
import { buildModel, partRows } from "@/lib/model3d";
import { describe, Model3D } from "./Model3D";
import { QtyInput } from "./QtyInput";

/** What the panel has picked: a wall group, and maybe one wall in it. */
export interface DrawingPick {
  group?: string;
  wall?: string;
  part?: string; // a slab or the roof, picked on the 3D model
}

interface Props {
  report: Report;
  plan: number;
  onPlan: (i: number) => void;
  pick: DrawingPick | null;
  onPick: (p: DrawingPick | null) => void;
  lit?: string; // group key to light up (hovered materials row)
  qty: number[];
  kg: number[];
  edits: WallEdits;
  onWall: (id: string, metres: number | undefined) => void;
  picks: Picks;
  onProduct: (key: string, name: string | undefined) => void;
  active: ActiveSwaps;
  onSwap: (group: string, id: string | undefined) => void;
  onQty: (i: number, v: string) => void;
  onClose: () => void;
  element?: string; // element the charts point at
  floor?: string; // floor the floor bars point at
  onElement: (id: string | null) => void;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const ZOOM_MAX = 8;

export function DrawingPanel(p: Props) {
  const R = p.report;
  const plan = R.plans[p.plan];
  const groups = useMemo(() => wallGroups(R, p.plan), [R, p.plan]);
  const group = groups.find((g) => g.key === p.pick?.group);
  const wall = group?.walls.find((w) => w.id === p.pick?.wall);
  const sheetOf = (page?: number) => R.sheets.find((s) => s.page === page);
  const groupKg = (g: WallGroup) => sum(g.rows.map((i) => p.kg[i]));
  const cmhc = /^(AB|BC|SK|MB|ON|QC|NB|NS|PE|NL|YT|NT|NU)_/.test(R.name);
  const design = R.name.replace(/_Drawings.*$/, "").replace(/_/g, " ");

  const [view, setView] = useState<"plan" | "3d">("plan");
  if (!plan) return null;
  const hasWalls = (plan.walls ?? []).length > 0;

  return (
    <aside className="drawings no-print" aria-label="Drawings">
      <div className="dp-head">
        <h2>Drawings</h2>
        <span className="seg small" role="group" aria-label="View">
          <button aria-pressed={view === "plan"} onClick={() => setView("plan")}>
            Plan
          </button>
          <button aria-pressed={view === "3d"} onClick={() => setView("3d")}>
            3D
          </button>
        </span>
        <button className="link" onClick={p.onClose}>
          Hide
        </button>
      </div>
      {R.plans.length > 1 && (
        <div className="tabs" role="tablist">
          {R.plans.map((pl, i) => (
            <button key={i} role="tab" aria-selected={i === p.plan} onClick={() => p.onPlan(i)}>
              {sheetOf(pl.page)?.sheet_no && <span className="code">{sheetOf(pl.page)!.sheet_no} </span>}
              {floorName(pl)}
            </button>
          ))}
        </div>
      )}
      {view === "3d" ? (
        <Model3D
          report={R}
          plan={p.plan}
          pick={p.pick}
          lit={p.lit}
          edits={p.edits}
          kg={p.kg}
          element={p.element}
          floor={p.floor}
          onElement={p.onElement}
          onPick={(k, pick) => {
            if (k !== p.plan) p.onPlan(k);
            p.onPick(pick);
          }}
        />
      ) : (
        <>
        <Viewer
          key={p.plan}
          report={R}
          planIx={p.plan}
          groups={groups}
          pick={p.pick}
          lit={p.lit}
          edits={p.edits}
          onPick={p.onPick}
          qty={p.qty}
          kg={p.kg}
        />
        <p className="source">
          {sheetOf(plan.page) ? `${sheetOf(plan.page)!.sheet_no} ${sheetOf(plan.page)!.title}` : plan.title}
          {plan.page ? `, PDF page ${plan.page}. ` : ". "}
          {cmhc ? `Source: Canada Mortgage and Housing Corporation (CMHC), Housing Design Catalogue: ${design}.` : ""}
        </p>
        </>
      )}
      {hasWalls ? (
        <table className="plain compact dp-groups">
          <thead>
            <tr>
              <th>Walls on this floor</th>
              <th className="r">Length (m)</th>
              <th className="r">kgCO₂e</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const len = groupLength(g, p.edits);
              return (
                <tr
                  key={g.key}
                  className={`pickable${p.pick?.group === g.key ? " picked" : ""}`}
                  onClick={() => p.onPick(p.pick?.group === g.key && !p.pick.wall ? null : { group: g.key })}
                >
                  <td>
                    <i className={`sw ${g.kind}`} />
                    {g.label}
                    <span className="muted"> · {g.walls.length}</span>
                  </td>
                  <td className="r num">
                    {fmt(len, 1)}
                    {Math.abs(len - g.length_m) > 0.005 && <span className="muted"> (drawn {fmt(g.length_m, 1)})</span>}
                  </td>
                  <td className="r num">{fmt(groupKg(g))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="muted small">This result has no wall-by-wall data. Read the set again to click walls.</p>
      )}

      {p.pick?.part && view === "3d" ? (
        <PartDetail report={R} part={p.pick.part} qty={p.qty} kg={p.kg} onQty={p.onQty} />
      ) : group ? (
        <Detail {...p} group={group} wall={wall} groupKg={groupKg(group)} />
      ) : (
        hasWalls && <p className="muted small dp-hint">Click a wall on the drawing, or a row above.</p>
      )}
    </aside>
  );
}

/** The plan image with every measured wall drawn on top; zoom with the wheel, drag to pan. */
function Viewer({
  report: R,
  planIx,
  groups,
  pick,
  lit,
  edits,
  onPick,
  qty,
  kg,
}: {
  report: Report;
  planIx: number;
  groups: WallGroup[];
  pick: DrawingPick | null;
  lit?: string;
  edits: WallEdits;
  onPick: (p: DrawingPick | null) => void;
  qty: number[];
  kg: number[];
}) {
  const plan = R.plans[planIx];
  const [mouse, setMouse] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(1); // screen px per image px at zoom 1
  const [view, setView] = useState({ z: 1, x: 0, y: 0 });
  const [hover, setHover] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setShown(el.clientWidth / plan.width));
    ro.observe(el);
    // wheel zoom about the pointer; a non-passive listener so the page doesn't scroll
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setView((v) => {
        const z = Math.min(ZOOM_MAX, Math.max(1, v.z * Math.exp(-e.deltaY * 0.0015)));
        const k = z / v.z;
        return clamp({ z, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k }, el);
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, [plan.width]);

  // a wall picked from outside (a table row) comes into view
  useEffect(() => {
    if (!pick?.wall || !box.current || view.z === 1) return;
    const w = groups.flatMap((g) => g.walls).find((x) => x.id === pick.wall);
    if (!w) return;
    const el = box.current;
    const [cx, cy] = [((w.line[0] + w.line[2]) / 2) * shown, ((w.line[1] + w.line[3]) / 2) * shown];
    setView((v) => clamp({ z: v.z, x: el.clientWidth / 2 - cx * v.z, y: el.clientHeight / 2 - cy * v.z }, el));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the pick changes
  }, [pick?.wall]);

  const zoomBy = (k: number) => {
    const el = box.current;
    if (!el) return;
    const [mx, my] = [el.clientWidth / 2, el.clientHeight / 2];
    setView((v) => {
      const z = Math.min(ZOOM_MAX, Math.max(1, v.z * k));
      return clamp({ z, x: mx - (mx - v.x) * (z / v.z), y: my - (my - v.y) * (z / v.z) }, el);
    });
  };

  const px = shown * view.z; // screen px per image px now
  const keyOf = (w: PlanWall) => groups.find((g) => g.walls.includes(w))?.key;
  const picked = (w: PlanWall) => (pick?.wall ? pick.wall === w.id : pick?.group === keyOf(w));
  const walls = plan.walls ?? [];
  const sel = walls.find((w) => w.id === pick?.wall);
  const hov = walls.find((w) => w.id === hover);
  const label = sel ?? hov;
  const lengthOf = (w: PlanWall) => edits[w.id] ?? w.length_m;

  return (
    <div className="dp-viewer">
      <div
        ref={box}
        className="dp-stage"
        style={{ aspectRatio: `${plan.width} / ${plan.height}`, width: `min(100%, calc(62vh * ${plan.width / plan.height}))` }}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
        }}
        onPointerMove={(e) => {
          setMouse({ x: e.clientX, y: e.clientY });
          const d = drag.current;
          if (!d || !box.current) return;
          const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
          if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
          if (d.moved) setView((v) => clamp({ z: v.z, x: d.vx + dx, y: d.vy + dy }, box.current!));
        }}
        onPointerLeave={() => setMouse(null)}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.moved) return;
          // a click: the wall under the pointer, else clear
          const hit = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.closest("[data-wall]");
          const id = hit?.getAttribute("data-wall");
          const w = walls.find((x) => x.id === id);
          if (w) onPick(pick?.wall === w.id ? null : { group: keyOf(w)!, wall: w.id });
          else onPick(null);
        }}
      >
        <div className="dp-layer" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- data: URL from the engine */}
          <img src={plan.image} alt={`${plan.title} with each measured wall drawn on top`} draggable={false} />
          <svg viewBox={`0 0 ${plan.width} ${plan.height}`} preserveAspectRatio="none">
            {walls.map((w) => {
              const [x1, y1, x2, y2] = w.line;
              const g = keyOf(w);
              const cls = [
                "wall",
                w.kind,
                picked(w) && "picked",
                (hover === w.id || (lit && lit === g)) && "lit",
                edits[w.id] === 0 && "removed",
                edits[w.id] != null && edits[w.id] !== 0 && "edited",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <g key={w.id} className={cls} data-wall={w.id} onPointerEnter={() => setHover(w.id)} onPointerLeave={() => setHover(null)}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} className="hit" vectorEffect="non-scaling-stroke" />
                  <line x1={x1} y1={y1} x2={x2} y2={y2} className="ink" vectorEffect="non-scaling-stroke" />
                </g>
              );
            })}
            {label && <Dim w={label} metres={lengthOf(label)} px={px} />}
          </svg>
        </div>
        <div className="dp-zoom" onPointerDown={(e) => e.stopPropagation()}>
          <button aria-label="Zoom in" onClick={() => zoomBy(1.6)}>
            +
          </button>
          <button aria-label="Zoom out" onClick={() => zoomBy(1 / 1.6)}>
            −
          </button>
          <button aria-label="Fit the drawing" onClick={() => setView({ z: 1, x: 0, y: 0 })} disabled={view.z === 1}>
            Fit
          </button>
        </div>
      </div>
      {hov && mouse && !drag.current && (
        <WallTip
          report={R}
          wall={hov}
          group={groups.find((g) => g.walls.includes(hov))}
          height={plan.height_m}
          edits={edits}
          qty={qty}
          kg={kg}
          at={mouse}
        />
      )}
      <div className="plan-legend small">
        <span>
          <i className="sw exterior" />
          Outside face <span className="num">{fmt(plan.perimeter_m, 1)}</span> m
        </span>
        <span>
          <i className="sw interior" />
          Interior walls <span className="num">{fmt(plan.interior_m, 1)}</span> m
        </span>
        <span>
          Height <span className="num">{fmt(plan.height_m, 2)}</span> m
        </span>
      </div>
    </div>
  );
}

/** Hover card: the wall's own share of each layer on its floor. */
function WallTip({
  report: R,
  wall: w,
  group: g,
  height,
  edits,
  qty,
  kg,
  at,
}: {
  report: Report;
  wall: PlanWall;
  group?: WallGroup;
  height: number;
  edits: WallEdits;
  qty: number[];
  kg: number[];
  at: { x: number; y: number };
}) {
  const len = edits[w.id] ?? w.length_m;
  const total = g ? groupLength(g, edits) : 0;
  const share = total > 0 ? len / total : 0;
  const rows = g?.rows ?? [];
  const carbon = rows.reduce((a, i) => a + kg[i] * share, 0);
  // the panel is on the right of the screen, so the card opens to the left of the pointer
  const style = {
    right: Math.max(8, window.innerWidth - at.x + 16),
    top: Math.min(at.y + 12, window.innerHeight - 40 - 22 * (rows.length + 3)),
  };
  return (
    <div className="wall-tip" style={style} role="tooltip">
      <b>
        {w.kind === "exterior" ? "Outside wall" : "Interior wall"}
        {w.type ? ` ${w.type}` : ""}
      </b>
      <div className="num">
        {fmt(len, 2)} m × {fmt(height, 2)} m = {fmt(len * height, 1)} m²
        {w.thickness_mm != null && <span className="muted"> · {w.thickness_mm} mm</span>}
        {edits[w.id] === 0 && <span className="muted"> · removed</span>}
      </div>
      {rows.length > 0 && (
        <table>
          <tbody>
            {rows.map((i) => (
              <tr key={i}>
                <td>{tidy(R.boq[i].item)}</td>
                <td className="r num nowrap">
                  {fmt(toShown(R.boq[i], qty[i]) * share, 2)} <span className="muted">{shownUnit(R.boq[i]).unit}</span>
                </td>
                <td className="r num">{fmt(kg[i] * share)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>This wall, kgCO₂e</td>
              <td className="r num">{fmt(carbon)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </div>
  );
}

/** Keep the zoomed drawing covering the stage. */
function clamp(v: { z: number; x: number; y: number }, el: HTMLElement) {
  const [w, h] = [el.clientWidth, el.clientHeight];
  return { z: v.z, x: Math.min(0, Math.max(w - w * v.z, v.x)), y: Math.min(0, Math.max(h - h * v.z, v.y)) };
}

/** Dimension label beside a wall, sized in screen pixels whatever the zoom. */
function Dim({ w, metres, px }: { w: PlanWall; metres: number; px: number }) {
  const [x1, y1, x2, y2] = w.line;
  const horizontal = Math.abs(y2 - y1) < Math.abs(x2 - x1);
  const size = 12 / px;
  const off = 10 / px;
  const [cx, cy] = [(x1 + x2) / 2, (y1 + y2) / 2];
  const text = `${fmt(metres, 2)} m`;
  return (
    <text
      className="dim"
      x={horizontal ? cx : cx + off}
      y={horizontal ? cy - off : cy}
      fontSize={size}
      strokeWidth={3 / px}
      textAnchor={horizontal ? "middle" : "start"}
      dominantBaseline={horizontal ? "auto" : "middle"}
    >
      {text}
    </text>
  );
}

/** The picked wall or wall group: its measurement, layers, products and swaps. */
function Detail(p: Props & { group: WallGroup; wall?: PlanWall; groupKg: number }) {
  const R = p.report;
  const plan = R.plans[p.plan];
  const g = p.group;
  const w = p.wall;
  const len = groupLength(g, p.edits);
  const opts = useMemo(() => choices(R), [R]);
  const swaps = R.swaps.filter((s) => s.rows.some(([i]) => g.rows.includes(i)));
  const floor = floorName(plan).toLowerCase();
  const kind = g.kind === "exterior" ? "Outside wall" : "Interior wall";
  const wLen = w ? (p.edits[w.id] ?? w.length_m) : 0;
  const share = len > 0 ? wLen / len : 0;

  return (
    <div className="dp-detail">
      <h3>
        {w ? `${kind}${g.type ? ` ${g.type}` : ""}` : g.label}
        <span className="muted">, {floor} floor</span>
      </h3>
      <dl className="facts dp-facts">
        {w ? (
          <>
            <div>
              <dt tabIndex={0} className="tip" data-tip="Measured along the drawn wall lines at the sheet scale. Type a new length to change it.">
                Length
              </dt>
              <dd>
                <CommitInput
                  value={+wLen.toFixed(2)}
                  className={`inline${p.edits[w.id] != null ? " edited" : ""}`}
                  label="Wall length in m"
                  onCommit={(v) => {
                    const n = parseFloat(v);
                    if (n >= 0) p.onWall(w.id, Math.abs(n - w.length_m) < 0.005 ? undefined : n);
                  }}
                />{" "}
                m
              </dd>
            </div>
            {p.edits[w.id] != null && (
              <div>
                <dt>On the drawing</dt>
                <dd>
                  <span className="num">{fmt(w.length_m, 2)}</span> m{" "}
                  <button className="link" onClick={() => p.onWall(w.id, undefined)}>
                    Reset
                  </button>
                </dd>
              </div>
            )}
            <div>
              <dt>Height</dt>
              <dd>
                <span className="num">{fmt(plan.height_m, 2)}</span> m
              </dd>
            </div>
            <div>
              <dt>Wall area</dt>
              <dd>
                <span className="num">{fmt(wLen * plan.height_m, 1)}</span> m²
              </dd>
            </div>
            {w.thickness_mm != null && (
              <div>
                <dt tabIndex={0} className="tip" data-tip="Gap between the two drawn faces; the wall type is the closest one in the assemblies schedule.">
                  Thickness
                </dt>
                <dd>
                  <span className="num">{w.thickness_mm}</span> mm
                </dd>
              </div>
            )}
            <div>
              <dt tabIndex={0} className="tip" data-tip="This wall's share of its wall type on this floor, by length.">
                Carbon
              </dt>
              <dd>
                <b className="num">{fmt(p.groupKg * share)}</b> kgCO₂e
              </dd>
            </div>
          </>
        ) : (
          <>
            <div>
              <dt tabIndex={0} className="tip" data-tip="Total length the takeoff counted for this wall type on this floor, with your wall edits.">
                Length
              </dt>
              <dd>
                <span className="num">{fmt(len, 1)}</span> m
              </dd>
            </div>
            <div>
              <dt>Height</dt>
              <dd>
                <span className="num">{fmt(plan.height_m, 2)}</span> m
              </dd>
            </div>
            <div>
              <dt>Carbon</dt>
              <dd>
                <b className="num">{fmt(p.groupKg)}</b> kgCO₂e
              </dd>
            </div>
          </>
        )}
      </dl>
      {w && (
        <p className="dp-actions">
          {p.edits[w.id] === 0 ? (
            <button className="btn" onClick={() => p.onWall(w.id, undefined)}>
              Put wall back
            </button>
          ) : (
            <button className="btn quiet tip" data-tip="Take this wall out of the count, e.g. a wall the plan shows that won't be built." onClick={() => p.onWall(w.id, 0)}>
              Remove wall
            </button>
          )}
        </p>
      )}

      {g.rows.length > 0 && (
        <>
          <h4>
            Layers{g.type ? ` of ${g.type}` : ""} on this floor
            {w && <span className="muted"> · all {g.walls.length} walls</span>}
          </h4>
          <table className="plain compact dp-layers">
            <thead>
              <tr>
                <th>Layer</th>
                <th className="r">Quantity</th>
                <th className="r">kgCO₂e</th>
              </tr>
            </thead>
            <tbody>
              {g.rows.map((i) => {
                const r = R.boq[i];
                const c = opts.get(i);
                const unit = shownUnit(r).unit;
                const base = kgPer(r, r.kgco2e, r.qty); // as drawn, per m² / m
                const per = (ratio: number) => (base != null ? ` · ${fmt(base * ratio, 1)} kg/${unit}` : "");
                return (
                  <tr key={i}>
                    <td>
                      <span className="dp-layer-name" title={r.item}>
                        {tidy(r.item)}
                      </span>
                      <span className={`st ${r.status}`}>{r.status}</span>
                      {c && (
                        <select
                          className="inline dp-product"
                          aria-label={`Product for ${tidy(r.item)}`}
                          value={p.picks[c.key] ?? ""}
                          onChange={(e) => p.onProduct(c.key, e.target.value || undefined)}
                        >
                          <option value="">
                            {r.status === "assumed" ? "As assumed" : "As read"}
                            {per(1)}
                          </option>
                          {c.options.map((o) => (
                            <option key={o.name} value={o.name}>
                              {o.name}
                              {per(o.ratio)}
                              {Math.abs(o.ratio - 1) < 0.005 ? " (same)" : ` (${o.ratio > 1 ? "+" : "−"}${fmt(Math.abs(o.ratio - 1) * 100)}%)`}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="r nowrap">
                      <QtyInput row={r} qty={p.qty[i]} onCommit={(v) => p.onQty(i, v)} />
                    </td>
                    <td className="r num">{fmt(p.kg[i])}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {opts.size > 0 && [...g.rows].some((i) => opts.has(i)) && (
            <p className="muted small">A product you pick applies to the same layer on every floor.</p>
          )}
        </>
      )}

      {swaps.length > 0 && (
        <>
          <h4>Swaps for these layers</h4>
          <ul className="dp-swaps">
            {swaps.map((s) => {
              const u = swapPerUnit(R.boq, s);
              return (
                <li key={s.id}>
                  <label title={s.note}>
                    <input
                      type="checkbox"
                      checked={p.active[s.group] === s.id}
                      onChange={(e) => p.onSwap(s.group, e.target.checked ? s.id : undefined)}
                    />{" "}
                    {arrows(s.label)}
                    {u && (
                      <span className="muted small block num">
                        {fmt(u.before, 1)} → {fmt(u.after, 1)} kgCO₂e per {u.unit}
                      </span>
                    )}
                  </label>
                  <span className={`num ${s.saved_kg >= 0 ? "good" : "bad"}`}>{signed(-s.saved_kg)}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** A slab or the roof picked on the 3D model: its carbon and the rows behind it. */
function PartDetail({ report: R, part: id, qty, kg, onQty }: { report: Report; part: string; qty: number[]; kg: number[]; onQty: (i: number, v: string) => void }) {
  const parts = useMemo(() => buildModel(R).parts, [R]);
  const part = parts.find((x) => x.id === id);
  if (!part) return null;
  const d = describe(R, kg, {}, part, parts);
  const rows = partRows(R, part);
  return (
    <div className="dp-detail">
      <h3>{d.title}</h3>
      <dl className="facts dp-facts">
        <div>
          <dt>Size</dt>
          <dd className="num">{d.line}</dd>
        </div>
        <div>
          <dt>Carbon</dt>
          <dd>
            <b className="num">{fmt(d.kg)}</b> kgCO₂e
            {d.m2 > 0 && <span className="muted num"> · {fmt(d.kg / d.m2, 1)} per m²</span>}
          </dd>
        </div>
      </dl>
      {rows.length > 0 && (
        <>
          <h4>Layers</h4>
          <table className="plain compact dp-layers">
            <thead>
              <tr>
                <th>Layer</th>
                <th className="r">Quantity</th>
                <th className="r">kgCO₂e</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i}>
                  <td>
                    <span className="dp-layer-name" title={R.boq[i].item}>
                      {tidy(R.boq[i].item)}
                    </span>
                    <span className={`st ${R.boq[i].status}`}>{R.boq[i].status}</span>
                  </td>
                  <td className="r nowrap">
                    <QtyInput row={R.boq[i]} qty={qty[i]} onCommit={(v) => onQty(i, v)} />
                  </td>
                  <td className="r num">{fmt(kg[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
