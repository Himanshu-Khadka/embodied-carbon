"use client";

import { forwardRef, Fragment, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { elementColor, elementIn, elementsFor } from "@/lib/elements";
import { familyColor, familyOf } from "@/lib/families";
import { floorOf, sourcesOf } from "@/lib/floors";
import { shownStatus } from "@/lib/carbon";
import type { Backing } from "@/lib/confirm";
import { type Focus, matches } from "@/lib/focus";
import { fmt } from "@/lib/format";
import { tidy, why } from "@/lib/text";
import type { Report } from "@/lib/types";
import { kgPer, shownUnit, toShown } from "@/lib/units";
import { QtyInput } from "./QtyInput";
import { PageLinks } from "./SourcePage";
import { Sign } from "./Sign";
import { type Find, findFor } from "@/lib/source";

const cite = (x: { sheet: string; page?: number }) => (x.page ? `${x.sheet ? `${x.sheet} ` : ""}p.${x.page}` : x.sheet);

type SortKey = "kg" | "item";

interface Props {
  report: Report;
  rows: number[]; // rows on the chosen floor
  floor?: string;
  onClearFloor: () => void;
  qty: number[];
  kg: number[];
  total: number;
  swapped: Set<number>;
  backing?: Backing[]; // who stands behind each row; "yours" on an assumed row shows as confirmed
  pin: Focus | null;
  hover: Focus | null;
  filterLabel: string;
  onHover: (f: Focus | null) => void;
  onClearPin: () => void;
  onQty: (i: number, v: string) => void;
  onReset: () => void;
  onCsv: () => void;
  onXlsx?: () => void;
  locate?: (i: number) => (() => void) | undefined; // show the row's walls on the drawing
  onPage?: (page: number, find?: Find) => void; // show a page of the drawing set, with the row's words marked
}

export const MaterialsTable = forwardRef<HTMLElement, Props>(function MaterialsTable(p, ref) {
  const R = p.report;
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("kg");
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (i: number) => setOpen((o) => (o.has(i) ? new Set([...o].filter((x) => x !== i)) : new Set([...o, i])));
  const edits = p.qty.filter((v, i) => v !== R.boq[i].qty).length;
  // rows are grouped by building element; groups start folded so the table reads as a summary
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true)); // the printed report lists every row
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const idx = p.rows
      .filter((i) => matches(R, i, p.pin))
      .filter((i) => {
        if (!needle) return true;
        const r = R.boq[i];
        return [r.item, r.category, r.material, familyOf(r.material).label, r.sheets ?? ""].join(" ").toLowerCase().includes(needle);
      });
    const by: Record<SortKey, (a: number, b: number) => number> = {
      kg: (a, b) => p.kg[b] - p.kg[a],
      item: (a, b) => tidy(R.boq[a].item).localeCompare(tidy(R.boq[b].item)),
    };
    return idx.sort(by[sort]);
  }, [R, p.rows, p.pin, p.kg, q, sort]);

  const shown = visible.reduce((a, i) => a + p.kg[i], 0);
  const groups = useMemo(() => {
    const by = new Map<string, number[]>();
    for (const i of visible) {
      const id = elementIn(R, R.boq[i].category).id;
      by.set(id, [...(by.get(id) ?? []), i]);
    }
    return [...by.entries()]
      .map(([id, idx]) => {
        const el = elementsFor(R).find((e) => e.id === id) ?? { id: "other", label: "Other", parts: [] };
        return {
          id,
          label: el.label,
          color: elementColor(el),
          idx,
          kg: idx.reduce((a, i) => a + p.kg[i], 0),
          assumed: idx.filter((i) => shownStatus(R.boq[i].status, p.backing?.[i]) === "assumed").length,
          edited: idx.filter((i) => p.qty[i] !== R.boq[i].qty).length,
        };
      })
      .sort((a, b) => b.kg - a.kg);
  }, [R, visible, p.kg, p.qty, p.backing]);
  // a search or a chart filter opens every group it leaves
  const forced = printing || !!q.trim() || !!p.pin;
  const isUnfolded = (id: string) => forced || unfolded.has(id);
  const allOpen = groups.every((g) => isUnfolded(g.id));
  const fold = (id: string) =>
    setUnfolded((u) => (u.has(id) ? new Set([...u].filter((x) => x !== id)) : new Set([...u, id])));
  const head = (key: SortKey, label: string, cls = "") => (
    <th className={cls} aria-sort={sort === key ? (key === "kg" ? "descending" : "ascending") : undefined}>
      <button onClick={() => setSort(key)}>{label}</button>
    </th>
  );

  return (
    <section ref={ref} style={{ scrollMarginTop: 24 }}>
      <div className="bar-head">
        <h2>Materials</h2>
        {p.floor && (
          <span className="chip">
            {p.floor}
            <button aria-label={`Show all floors`} onClick={p.onClearFloor}>
              ×
            </button>
          </span>
        )}
        {p.pin && (
          <span className="chip">
            {p.filterLabel}
            <button aria-label={`Clear filter ${p.filterLabel}`} onClick={p.onClearPin}>
              ×
            </button>
          </span>
        )}
        <span style={{ flex: 1 }} />
        <input
          className="search"
          type="search"
          placeholder="Search"
          aria-label="Search materials"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {!forced && groups.length > 0 && (
          <button className="link" onClick={() => setUnfolded(allOpen ? new Set() : new Set(groups.map((g) => g.id)))}>
            {allOpen ? "Fold all" : "Show all rows"}
          </button>
        )}
        {edits > 0 && (
          <button className="link" onClick={p.onReset}>
            Undo {edits} edit{edits > 1 ? "s" : ""}
          </button>
        )}
        <button className="link" onClick={p.onCsv}>
          CSV
        </button>
        {p.onXlsx && (
          <button className="link tip" data-tip="Workbook with the summary, city limits, contribution analysis, every row and the alternatives." onClick={p.onXlsx}>
            Excel
          </button>
        )}
      </div>
      <table className="plain bom">
        <colgroup>
          <col className="c-item" />
          <col className="c-floor" />
          <col className="c-mat" />
          <col className="c-qty" />
          <col className="c-kg" />
          <col className="c-share" />
          <col className="c-src" />
        </colgroup>
        <thead>
          <tr>
            {head("item", "Item")}
            <th>Floor</th>
            <th>Material</th>
            <th className="r">Quantity</th>
            {head("kg", "kgCO₂e", "r")}
            <th className="r">Share</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          {visible.length === 0 && (
            <tr>
              <td colSpan={7} className="muted empty">
                No rows match.
              </td>
            </tr>
          )}
          {groups.map((g) => (
            <Fragment key={g.id}>
              <tr className={`group${isUnfolded(g.id) ? " open" : ""}`}>
                <td colSpan={4}>
                  <button className="fold" aria-expanded={isUnfolded(g.id)} onClick={() => fold(g.id)} disabled={forced}>
                    <span className="chev" aria-hidden />
                    <i className="sw" style={{ background: g.color }} />
                    <b>{g.label}</b>
                    <span className="muted">
                      {g.idx.length} row{g.idx.length > 1 ? "s" : ""}
                      {g.edited > 0 && ` · ${g.edited} edited`}
                    </span>
                  </button>
                </td>
                <td className="r num">
                  <b>{fmt(g.kg)}</b>
                </td>
                <td className="r num">{fmt((100 * g.kg) / (p.total || 1), 1)}%</td>
                <td className="small">{g.assumed > 0 ? <span className="st assumed"><Sign kind="assumed" /> {g.assumed} to confirm</span> : <span className="muted">{R.kind === "list" ? "as entered" : "all from drawings"}</span>}</td>
              </tr>
              {isUnfolded(g.id) && g.idx.map((i) => {
            const r = R.boq[i];
            const fam = familyOf(r.material);
            const on = !!p.hover && p.hover.row == null && (p.hover.element || p.hover.family) && matches(R, i, p.hover);
            const src = sourcesOf(R, i);
            const isOpen = open.has(i);
            return (
              <Fragment key={i}>
                <tr
                  className={`${p.swapped.has(i) ? "swapped" : ""}${on || p.hover?.row === i ? " on" : ""}`}
                  onPointerEnter={() => p.onHover({ row: i })}
                  onPointerLeave={() => p.onHover(null)}
                >
                  <td className="item" title={[r.item, r.assembly, r.note].filter(Boolean).join(" · ")}>
                    {tidy(r.item)}
                    {p.swapped.has(i) && <span className="tag">swapped</span>}
                  </td>
                  <td className="muted nowrap">{floorOf(R, i)}</td>
                  <td className="nowrap">
                    <i className="sw" style={{ background: familyColor(fam) }} />
                    {fam.label}
                  </td>
                  <td className="r nowrap">
                    <QtyInput row={r} qty={p.qty[i]} onCommit={(v) => p.onQty(i, v)} />
                  </td>
                  <td className="r num">{fmt(p.kg[i])}</td>
                  <td className="r num muted">{fmt((100 * p.kg[i]) / (p.total || 1), 1)}%</td>
                  <td className="small src-cell">
                    <button className="audit" title={r.status === "assumed" ? why(r) : undefined} aria-expanded={isOpen} onClick={() => toggle(i)}>
                      <span className={`st ${shownStatus(r.status, p.backing?.[i])}`}>
                        <Sign kind={shownStatus(r.status, p.backing?.[i])} /> {shownStatus(r.status, p.backing?.[i])}
                      </span>
                      {r.by === "ai" && <span className="by-ai">AI</span>}
                      {r.status === "assumed" ? (
                        <span className="why">{why(r)}</span>
                      ) : (
                        <span className="code">
                          {src.length ? cite(src[0]) : "–"}
                          {src.length > 1 && ` +${src.length - 1}`}
                        </span>
                      )}
                    </button>
                    <span className="print-only src-print">
                      {src.map(cite).join(", ") || "no sheet"}
                      {r.by === "ai" && " · read by AI"}
                      {r.source && ` · ${r.source}`}
                    </span>
                  </td>
                </tr>
                {isOpen && (
                  <tr className="trail">
                    <td colSpan={7}>
                      <dl>
                        {r.status === "assumed" && (
                        <>
                          <dt>Why assumed</dt>
                          <dd>{why(r)}</dd>
                        </>
                      )}
                      <dt>As drawn</dt>
                        <dd>
                          {r.item}
                        </dd>
                      <dt>From</dt>
                        <dd>
                          {src.length
                            ? src.map((x, k) => (
                                <span key={k} className="src-line">
                                  <b className="code">{x.sheet || "page"}</b> {x.title}
                                  {x.page ? `, PDF page ${x.page}` : ""}
                                  {x.page ? <PageLinks report={R} page={x.page} onPage={(page) => p.onPage?.(page, findFor(r))} /> : null}
                                </span>
                              ))
                            : "Not tied to a sheet"}
                        </dd>
                        <dt>How</dt>
                        <dd>{[r.by === "ai" && "read by AI from the sheet named", r.source, r.assembly && `assembly ${r.assembly}`, r.note].filter(Boolean).join(" · ") || r.status}</dd>
                        {p.locate?.(i) && (
                          <>
                            <dt>Drawing</dt>
                            <dd>
                              <button className="link" onClick={p.locate(i)}>
                                Show these walls on the drawing
                              </button>
                            </dd>
                          </>
                        )}
                        <dt>Quantity</dt>
                        <dd className="num">
                          {fmt(toShown(r, r.qty), 2)} {shownUnit(r).unit}
                          {shownUnit(r).detail && ` (${shownUnit(r).detail})`} on the drawings
                          {shownUnit(r).per !== 1 && <span className="muted"> · counted as {fmt(r.qty, 2)} {r.unit}</span>}
                          {p.qty[i] !== r.qty && (
                            <>
                              , <b>edited to {fmt(toShown(r, p.qty[i]), 2)}</b>
                            </>
                          )}
                        </dd>
                        <dt>Factor</dt>
                        <dd>
                          {kgPer(r, p.kg[i], p.qty[i]) != null && (
                            <span className="num">
                              {fmt(kgPer(r, p.kg[i], p.qty[i])!, 2)} kgCO₂e/{shownUnit(r).unit} ·{" "}
                            </span>
                          )}
                          {r.factor || "–"}
                        </dd>
                        {r.stages && (
                          <>
                            <dt>After A1–A3</dt>
                            <dd>{r.stages.basis}</dd>
                          </>
                        )}
                      </dl>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
            </Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4}>{p.pin || q || p.floor ? `${visible.length} of ${R.boq.length} rows` : `${R.boq.length} rows`}</td>
            <td className="r num">{fmt(shown)}</td>
            <td className="r num">{fmt((100 * shown) / (p.total || 1), 1)}%</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </section>
  );
});
