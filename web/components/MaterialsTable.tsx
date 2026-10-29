"use client";

import { forwardRef, useMemo, useState } from "react";
import { elementOf } from "@/lib/elements";
import { familyColor, familyOf } from "@/lib/families";
import { type Focus, matches } from "@/lib/focus";
import { fmt } from "@/lib/format";
import type { Report } from "@/lib/types";
import { CommitInput } from "./CommitInput";

type SortKey = "kg" | "element" | "item";

interface Props {
  report: Report;
  qty: number[];
  kg: number[];
  total: number;
  swapped: Set<number>;
  pin: Focus | null;
  hover: Focus | null;
  filterLabel: string;
  onHover: (f: Focus | null) => void;
  onClearPin: () => void;
  onQty: (i: number, v: string) => void;
  onReset: () => void;
  onCsv: () => void;
}

export const MaterialsTable = forwardRef<HTMLElement, Props>(function MaterialsTable(p, ref) {
  const R = p.report;
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("kg");
  const edits = p.qty.filter((v, i) => v !== R.boq[i].qty).length;

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const idx = R.boq
      .map((_, i) => i)
      .filter((i) => matches(R, i, p.pin))
      .filter((i) => {
        if (!needle) return true;
        const r = R.boq[i];
        return [r.item, r.category, r.material, familyOf(r.material).label, r.sheets ?? ""].join(" ").toLowerCase().includes(needle);
      });
    const by: Record<SortKey, (a: number, b: number) => number> = {
      kg: (a, b) => p.kg[b] - p.kg[a],
      element: (a, b) => elementOf(R.boq[a].category).label.localeCompare(elementOf(R.boq[b].category).label) || p.kg[b] - p.kg[a],
      item: (a, b) => R.boq[a].item.localeCompare(R.boq[b].item),
    };
    return idx.sort(by[sort]);
  }, [R, p.pin, p.kg, q, sort]);

  const shown = visible.reduce((a, i) => a + p.kg[i], 0);
  const head = (key: SortKey, label: string, cls = "") => (
    <th className={cls} aria-sort={sort === key ? (key === "kg" ? "descending" : "ascending") : undefined}>
      <button onClick={() => setSort(key)}>{label}</button>
    </th>
  );

  return (
    <section ref={ref} style={{ scrollMarginTop: 24 }}>
      <div className="bar-head">
        <h2>Materials</h2>
        {p.pin && (
          <span className="chip">
            {p.filterLabel}
            <button aria-label={`Clear filter ${p.filterLabel}`} onClick={p.onClearPin}>
              ×
            </button>
          </span>
        )}
        <span style={{ flex: 1 }} />
        <input className="search" type="search" placeholder="Search" aria-label="Search materials" value={q} onChange={(e) => setQ(e.target.value)} />
        {edits > 0 && (
          <button className="link" onClick={p.onReset}>
            Undo {edits} edit{edits > 1 ? "s" : ""}
          </button>
        )}
        <button className="link" onClick={p.onCsv}>
          CSV
        </button>
      </div>
      <table className="plain bom">
        <thead>
          <tr>
            {head("element", "Element")}
            {head("item", "Item")}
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
          {visible.map((i) => {
            const r = R.boq[i];
            const fam = familyOf(r.material);
            const on = !!p.hover && p.hover.row == null && (p.hover.element || p.hover.family) && matches(R, i, p.hover);
            return (
              <tr
                key={i}
                className={`${p.swapped.has(i) ? "swapped" : ""}${on || p.hover?.row === i ? " on" : ""}`}
                onPointerEnter={() => p.onHover({ row: i })}
                onPointerLeave={() => p.onHover(null)}
              >
                <td className="muted">{elementOf(r.category).label}</td>
                <td title={[r.assembly, r.note].filter(Boolean).join(" · ")}>
                  {r.item}
                  {p.swapped.has(i) && <span className="tag">swapped</span>}
                </td>
                <td className="nowrap">
                  <i className="sw" style={{ background: familyColor(fam) }} />
                  {fam.label}
                </td>
                <td className="r nowrap">
                  <CommitInput
                    value={+p.qty[i].toFixed(2)}
                    className={`qty${p.qty[i] !== r.qty ? " edited" : ""}`}
                    label={`Quantity of ${r.item} in ${r.unit}`}
                    onCommit={(v) => p.onQty(i, v)}
                  />{" "}
                  <span className="muted unit">{r.unit}</span>
                </td>
                <td className="r num">{fmt(p.kg[i])}</td>
                <td className="r num muted">{fmt((100 * p.kg[i]) / (p.total || 1), 1)}%</td>
                <td className="nowrap small" title={r.factor}>
                  <span className={`st ${r.status}`}>{r.status}</span>
                  {r.sheets && <span className="code muted"> {r.sheets}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4}>{p.pin || q ? `${visible.length} of ${R.boq.length} rows` : `${R.boq.length} rows`}</td>
            <td className="r num">{fmt(shown)}</td>
            <td className="r num">{fmt((100 * shown) / (p.total || 1), 1)}%</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </section>
  );
});
