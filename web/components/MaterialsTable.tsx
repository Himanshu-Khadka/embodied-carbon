"use client";

import { forwardRef, useMemo, useState } from "react";
import { FAMILIES, familyColor, familyOf } from "@/lib/families";
import { fmt } from "@/lib/format";
import type { Report } from "@/lib/types";
import { type Focus, matches } from "./CarbonMap";
import { CommitInput } from "./CommitInput";

type SortKey = "kg" | "part" | "item";

interface Props {
  report: Report;
  qty: number[];
  kg: number[];
  total: number;
  swapped: Set<number>;
  pin: Focus | null;
  hover: Focus | null;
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
        return [r.item, r.category, r.assembly, r.material, familyOf(r.material).label, r.sheets ?? ""].join(" ").toLowerCase().includes(needle);
      });
    const by: Record<SortKey, (a: number, b: number) => number> = {
      kg: (a, b) => p.kg[b] - p.kg[a],
      part: (a, b) => R.boq[a].category.localeCompare(R.boq[b].category) || p.kg[b] - p.kg[a],
      item: (a, b) => R.boq[a].item.localeCompare(R.boq[b].item),
    };
    return idx.sort(by[sort]);
  }, [R, p.pin, p.kg, q, sort]);

  const shown = visible.reduce((a, i) => a + p.kg[i], 0);
  const maxKg = Math.max(...p.kg, 1);
  const pinLabel = p.pin
    ? [p.pin.part, p.pin.family && FAMILIES.find((f) => f.id === p.pin!.family)?.label].filter(Boolean).join(" · ")
    : "";
  const head = (key: SortKey, label: string, cls = "") => (
    <th className={cls} aria-sort={sort === key ? (key === "kg" ? "descending" : "ascending") : undefined}>
      <button onClick={() => setSort(key)}>
        {label}
        {sort === key ? (key === "kg" ? " ↓" : " ↑") : ""}
      </button>
    </th>
  );

  return (
    <section className="section" ref={ref} aria-labelledby="bom-h" style={{ scrollMarginTop: 72 }}>
      <header>
        <div>
          <h2 id="bom-h">Materials and quantities</h2>
          <p className="sub">
            {R.boq.length} rows read from the drawings. Change any quantity and every total updates.
          </p>
        </div>
      </header>
      <div className="toolbar">
        <input
          className="field"
          type="search"
          placeholder="Search item, part, material or sheet"
          aria-label="Search materials"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {p.pin && (
          <span className="chip">
            {pinLabel}
            <button aria-label={`Clear filter ${pinLabel}`} onClick={p.onClearPin}>
              ×
            </button>
          </span>
        )}
        <span style={{ flex: 1 }} />
        {edits > 0 && (
          <button className="btn quiet" onClick={p.onReset}>
            Undo {edits} edit{edits > 1 ? "s" : ""}
          </button>
        )}
        <button className="btn" onClick={p.onCsv}>
          Download CSV
        </button>
      </div>
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              {head("part", "Part")}
              {head("item", "Item")}
              <th>Material</th>
              <th className="r">Quantity</th>
              {head("kg", "kgCO2e", "r")}
              <th>Status</th>
              <th>Sheets</th>
              <th>Carbon factor</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={8} className="muted" style={{ padding: "var(--space-6)", textAlign: "center" }}>
                  No rows match. Clear the search or the filter.
                </td>
              </tr>
            )}
            {visible.map((i) => {
              const r = R.boq[i];
              const fam = familyOf(r.material);
              const on = !!p.hover && p.hover.row == null && matches(R, i, p.hover);
              return (
                <tr
                  key={i}
                  className={`${p.swapped.has(i) ? "swapped" : ""}${on || p.hover?.row === i ? " on" : ""}`}
                  onPointerEnter={() => p.onHover({ row: i })}
                  onPointerLeave={() => p.onHover(null)}
                >
                  <td>
                    {r.category}
                    <div className="note code">{r.assembly}</div>
                  </td>
                  <td>
                    <div className="item">{r.item}</div>
                    {r.note && <div className="note">{r.note}</div>}
                    {p.swapped.has(i) && <div className="note" style={{ color: "var(--color-success)" }}>Swap applied</div>}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <span className="key">
                      <i className={fam.slot ? "" : "hatch"} style={{ background: familyColor(fam) }} />
                      {fam.label}
                    </span>
                  </td>
                  <td className="r" style={{ whiteSpace: "nowrap" }}>
                    <CommitInput
                      value={+p.qty[i].toFixed(2)}
                      className={`qty${p.qty[i] !== r.qty ? " edited" : ""}`}
                      label={`Quantity of ${r.item} in ${r.unit}`}
                      onCommit={(v) => p.onQty(i, v)}
                    />{" "}
                    <span className="muted">{r.unit}</span>
                    {p.qty[i] !== r.qty && <div className="note num">drawings: {fmt(r.qty, 2)}</div>}
                  </td>
                  <td className="r">
                    <div className="share">
                      <span className="num">{fmt(p.kg[i])}</span>
                      <span className="bar" aria-hidden>
                        <i style={{ width: `${(100 * p.kg[i]) / maxKg}%`, background: familyColor(fam) }} />
                      </span>
                    </div>
                  </td>
                  <td>
                    <span className={`badge ${r.status}`}>{r.status}</span>
                  </td>
                  <td className="code" style={{ whiteSpace: "nowrap", fontSize: "var(--text-xs)" }}>
                    {r.sheets ?? ""}
                  </td>
                  <td className="src" title={r.factor}>
                    {r.factor}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>{p.pin || q ? `${visible.length} of ${R.boq.length} rows` : "Total"}</td>
              <td className="r num">{fmt(shown)}</td>
              <td colSpan={3} className="muted" style={{ fontWeight: 400 }}>
                {p.pin || q ? `${fmt((100 * shown) / (p.total || 1), 1)}% of ${fmt(p.total)}` : "kgCO2e, A1–A3"}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
});
