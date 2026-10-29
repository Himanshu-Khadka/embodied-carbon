"use client";

import { useMemo, useState } from "react";
import { boqCsv, summarize, withFloorArea, withPileLength } from "@/lib/carbon";
import { fmt } from "@/lib/format";
import type { ActiveSwaps, Facts, Report } from "@/lib/types";
import { CommitInput } from "./CommitInput";
import { PlanView } from "./PlanView";

const JURISDICTIONS = ["", "Alberta", "British Columbia", "Saskatchewan", "Manitoba", "Ontario", "Quebec", "Atlantic Canada", "Territories"];

// One loaded report. Mount with a new key per load so edits start fresh.
export function Results({ report: R }: { report: Report }) {
  const [qty, setQty] = useState(() => R.boq.map((r) => r.qty));
  const [active, setActive] = useState<ActiveSwaps>({});
  const [facts, setFacts] = useState<Facts>({ jurisdiction: "", area: "", pile: R.pile_length_m || 6 });
  const [byAssembly, setByAssembly] = useState(false);
  const [floorTab, setFloorTab] = useState(0);
  const [catFilter, setCatFilter] = useState("");

  const s = useMemo(() => summarize(R, qty, active, byAssembly), [R, qty, active, byAssembly]);
  const pct = (v: number) => (100 * v) / (s.total || 1);
  const area = +facts.area || R.floor_area_m2;
  const used = new Set(R.boq.flatMap((r) => (r.sheets ?? "").split(", ")).filter(Boolean));
  const maxBar = s.groups.length ? s.groups[0][1] : 1;
  const gaps = R.gaps ?? [];

  const setPile = (v: string) => {
    const n = parseFloat(v);
    if (!(n > 0)) return;
    setFacts({ ...facts, pile: n });
    setQty(withPileLength(R, qty, n));
  };
  const setArea = (v: string) => {
    const a = parseFloat(v) > 0 ? v : "";
    setFacts({ ...facts, area: a });
    setQty(withFloorArea(R, qty, +a));
  };
  const setRowQty = (i: number, v: string) => {
    const n = parseFloat(v);
    if (isNaN(n) || n < 0) return;
    setQty(qty.map((q, j) => (j === i ? n : q)));
  };
  const downloadCsv = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([boqCsv(R, qty, active, facts)], { type: "text/csv" }));
    a.download = `${R.name}_boq.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      {gaps.length > 0 && (
        <div className="gaps">
          <h2>
            Gap report: {gaps.length} thing{gaps.length > 1 ? "s" : ""} could not be read from these drawings
          </h2>
          <ul>
            {gaps.map((g, i) => (
              <li key={i}>
                <b>{g.lost}</b>: {g.action || "not counted"} <span className="why">({g.reason})</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="cards">
        <div className="card">
          <div className="k">Total, {R.module}</div>
          <div className="v">{fmt(s.total)}</div>
          <div className="s">kgCO2e · {R.name}</div>
        </div>
        <div className="card">
          <div className="k">Intensity</div>
          <div className="v">{area ? fmt(s.total / area) : "n/a"}</div>
          <div className="s">
            {area
              ? `kgCO2e per m² of floor (${fmt(area)} m², ${+facts.area ? "entered" : R.area_source || "measured to outside face"})`
              : "floor area not found: enter it under project facts"}
          </div>
        </div>
        <div className="card">
          <div className="k">Saved by swaps</div>
          <div className="v saved">{fmt(s.saved)}</div>
          <div className="s">{fmt(s.before ? (100 * s.saved) / s.before : 0, 1)}% of the original</div>
        </div>
        <div className="card">
          <div className="k">Read from drawings</div>
          <div className="v">{fmt(s.total ? 100 * (1 - s.byStatus.assumed / s.total) : 0)}%</div>
          <div className="split">
            <span style={{ width: `${pct(s.byStatus.measured)}%`, background: "var(--accent)" }} />
            <span style={{ width: `${pct(s.byStatus.inferred)}%`, background: "#2a5c9a" }} />
            <span style={{ width: `${pct(s.byStatus.assumed)}%`, background: "var(--warn)" }} />
          </div>
          <div className="s">
            {fmt(pct(s.byStatus.measured))}% measured · {fmt(pct(s.byStatus.inferred))}% inferred ·{" "}
            {fmt(pct(s.byStatus.assumed))}% assumed
          </div>
        </div>
      </div>

      <section className="panel">
        <h2>Project facts (not on the drawings)</h2>
        <div className="facts">
          <label>
            Jurisdiction{" "}
            <select value={facts.jurisdiction} onChange={(e) => setFacts({ ...facts, jurisdiction: e.target.value })}>
              {JURISDICTIONS.map((j) => (
                <option key={j}>{j}</option>
              ))}
            </select>
          </label>
          <label>
            Floor area for kg/m² <CommitInput value={facts.area} placeholder={fmt(R.floor_area_m2)} onCommit={setArea} /> m²
          </label>
          <label>
            Screw pile length <CommitInput value={facts.pile} onCommit={setPile} /> m{" "}
            <span className="note">
              (pile supplier sets it after the soil test; {R.pile_length_m} m used until you enter it)
            </span>
          </label>
        </div>
      </section>

      <section className="grid2">
        <div className="panel">
          <h2>
            Where the carbon is{" "}
            <span className="seg">
              <button className={byAssembly ? "" : "on"} onClick={() => setByAssembly(false)}>
                by category
              </button>
              <button className={byAssembly ? "on" : ""} onClick={() => setByAssembly(true)}>
                by assembly
              </button>
            </span>
          </h2>
          {s.groups.map(([c, v]) => (
            <div className="bar" key={c}>
              <span>{c}</span>
              <span className="track">
                <span className="fill" style={{ display: "block", width: `${(100 * v) / maxBar}%` }} />
              </span>
              <span className="n">{fmt(v)}</span>
            </div>
          ))}
        </div>
        <div className="panel">
          <h2>Lower-carbon swaps, biggest saving first</h2>
          {R.swaps.length ? (
            R.swaps.map((sw) => (
              <label className="swap" key={sw.id}>
                <input
                  type="checkbox"
                  checked={active[sw.group] === sw.id}
                  onChange={(e) => setActive({ ...active, [sw.group]: e.target.checked ? sw.id : undefined })}
                />
                <span>
                  {sw.label}
                  <div className="note">
                    {sw.note}
                    <br />
                    EPD: {sw.factor}
                  </div>
                </span>
                <span className="save">−{fmt(sw.saved_kg)} kg</span>
              </label>
            ))
          ) : (
            <p className="note">No swaps apply to this house.</p>
          )}
        </div>
      </section>

      <section className="panel">
        <h2>What was measured</h2>
        <div className="tabs">
          {R.plans.map((p, i) => (
            <button key={i} className={i === floorTab ? "on" : ""} onClick={() => setFloorTab(i)}>
              {p.floor} floor
            </button>
          ))}
        </div>
        {R.plans.length ? (
          <PlanView plan={R.plans[Math.min(floorTab, R.plans.length - 1)]} setName={R.name} />
        ) : (
          <p className="note">No floor plan could be measured (see gap report).</p>
        )}
      </section>

      <section className="panel">
        <h2>Bill of quantities</h2>
        <div className="toolbar">
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
            <option value="">All categories</option>
            {s.cats.map(([c]) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <button onClick={downloadCsv}>Download CSV</button>
          <button onClick={() => setQty(R.boq.map((r) => r.qty))}>Reset edits</button>
          <span className="hint">Edit any quantity; totals update at once.</span>
        </div>
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Item</th>
                <th className="num">Quantity</th>
                <th>Unit</th>
                <th className="num">kgCO2e</th>
                <th>Status</th>
                <th>Sheets</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {R.boq.map((r, i) =>
                catFilter && r.category !== catFilter ? null : (
                  <tr key={i} className={s.swapped.has(i) ? "swapped" : ""}>
                    <td>{r.category}</td>
                    <td>
                      {r.assembly} · {r.item}
                      {r.note && <div style={{ color: "var(--muted)", fontSize: 12 }}>{r.note}</div>}
                    </td>
                    <td className="num">
                      <CommitInput
                        value={+qty[i].toFixed(2)}
                        className={qty[i] !== r.qty ? "edited" : ""}
                        onCommit={(v) => setRowQty(i, v)}
                      />
                    </td>
                    <td>{r.unit}</td>
                    <td className="num">{fmt(s.kg[i])}</td>
                    <td>
                      <span className={`badge ${r.status}`}>{r.status}</span>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>{r.sheets ?? ""}</td>
                    <td style={{ color: "var(--muted)", fontSize: 12 }}>{r.factor}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h2>
          Sheets in this set ({R.sheets.length}; {R.sheets.filter((x) => used.has(x.sheet_no)).length} used for
          quantities, in black)
        </h2>
        <ul className="sheets">
          {R.sheets.map((x, i) => (
            <li key={i} className={used.has(x.sheet_no) ? "used" : ""}>
              <b>{x.sheet_no}</b>
              {x.title}
            </li>
          ))}
        </ul>
      </section>

      <section className="grid2">
        <div className="panel">
          <h2>Read from the drawings</h2>
          <ul className="notes">
            {R.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
        <div className="panel">
          <h2>Not counted</h2>
          <ul className="notes">
            {R.not_counted.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
          <p className="hint">Thin films, unnamed finishes and items with no size on the drawings.</p>
        </div>
      </section>
    </>
  );
}
