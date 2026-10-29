"use client";

import { useMemo, useRef, useState } from "react";
import { boqCsv, summarize, withFloorArea, withPileLength } from "@/lib/carbon";
import { fmt } from "@/lib/format";
import type { ActiveSwaps, Facts, Report } from "@/lib/types";
import { CarbonMap, type Focus } from "./CarbonMap";
import { CommitInput } from "./CommitInput";
import { MaterialsTable } from "./MaterialsTable";
import { PlanView } from "./PlanView";

const JURISDICTIONS = ["", "Alberta", "British Columbia", "Saskatchewan", "Manitoba", "Ontario", "Quebec", "Atlantic Canada", "Territories"];
const STATUS_COLOR = { measured: "var(--color-success)", inferred: "var(--color-info)", assumed: "var(--color-warning)" };

// One loaded report. Mount with a new key per load so edits start fresh.
export function Results({ report: R }: { report: Report }) {
  const [qty, setQty] = useState(() => R.boq.map((r) => r.qty));
  const [active, setActive] = useState<ActiveSwaps>({});
  const [facts, setFacts] = useState<Facts>({ jurisdiction: "", area: "", pile: R.pile_length_m || 6 });
  const [hover, setHover] = useState<Focus | null>(null);
  const [pin, setPin] = useState<Focus | null>(null);
  const [floorTab, setFloorTab] = useState(0);
  const tableRef = useRef<HTMLElement>(null);

  const s = useMemo(() => summarize(R, qty, active, false), [R, qty, active]);
  const area = +facts.area || R.floor_area_m2;
  const pct = (v: number) => (100 * v) / (s.total || 1);
  const used = new Set(R.boq.flatMap((r) => (r.sheets ?? "").split(", ")).filter(Boolean));
  const gaps = R.gaps ?? [];
  const design = R.name.replace(/_Drawings.*$/, "").replace(/_/g, " ");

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
    a.download = `${R.name}_materials.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      {gaps.length > 0 && (
        <details className="gaps" open={gaps.length <= 3}>
          <summary>
            {gaps.length} thing{gaps.length > 1 ? "s" : ""} could not be read from these drawings
          </summary>
          <ul>
            {gaps.map((g, i) => (
              <li key={i}>
                <b>{g.lost}</b>: {g.action || "not counted"} <span className="muted">({g.reason})</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="summary">
        <div>
          <div className="k">Embodied carbon, {R.module}</div>
          <div className="v big num">
            {fmt(s.total)}
            <small>kgCO2e</small>
          </div>
          <div className="s">{design}</div>
        </div>
        <div>
          <div className="k">Per m² of floor</div>
          <div className="v num">{area ? fmt(s.total / area) : "–"}</div>
          <div className="s">
            {area ? `${fmt(area)} m², ${+facts.area ? "entered" : R.area_source}` : "Floor area not found. Enter it under project facts."}
          </div>
        </div>
        <div>
          <div className="k">Read from the drawings</div>
          <div className="v num">{fmt(100 - pct(s.byStatus.assumed))}%</div>
          <div className="split" aria-hidden>
            {(["measured", "inferred", "assumed"] as const).map(
              (k) => s.byStatus[k] > 0 && <span key={k} style={{ flex: `${s.byStatus[k]} 0 0`, background: STATUS_COLOR[k] }} />,
            )}
          </div>
          <div className="s">
            {fmt(pct(s.byStatus.measured))}% measured · {fmt(pct(s.byStatus.inferred))}% inferred · {fmt(pct(s.byStatus.assumed))}% assumed
          </div>
        </div>
        <div>
          <div className="k">Saved by swaps</div>
          <div className="v num" style={{ color: s.saved > 0 ? "var(--color-success)" : undefined }}>
            {s.saved > 0 ? `−${fmt(s.saved)}` : "0"}
          </div>
          <div className="s">{s.saved > 0 ? `${fmt((100 * s.saved) / s.before, 1)}% lower than the drawings` : "Tick a swap below to compare"}</div>
        </div>
      </div>

      <CarbonMap
        report={R}
        kg={s.kg}
        total={s.total}
        area={area}
        hover={hover}
        pin={pin}
        onHover={setHover}
        onPin={setPin}
        onShowRows={() => tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
      />

      <MaterialsTable
        ref={tableRef}
        report={R}
        qty={qty}
        kg={s.kg}
        total={s.total}
        swapped={s.swapped}
        pin={pin}
        hover={hover}
        onHover={setHover}
        onClearPin={() => setPin(null)}
        onQty={setRowQty}
        onReset={() => setQty(R.boq.map((r) => r.qty))}
        onCsv={downloadCsv}
      />

      <section className="section cols">
        <div>
          <header>
            <div>
              <h2>Lower-carbon swaps</h2>
              <p className="sub">Biggest saving first. Each swap keeps the same thermal or structural job.</p>
            </div>
          </header>
          {R.swaps.length ? (
            <ul className="swaps">
              {R.swaps.map((sw) => (
                <li key={sw.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={active[sw.group] === sw.id}
                      onChange={(e) => setActive({ ...active, [sw.group]: e.target.checked ? sw.id : undefined })}
                    />
                    <span>
                      {sw.label}
                      <div className="note">{sw.note}</div>
                      <div className="note">EPD: {sw.factor}</div>
                    </span>
                    <span className="save">−{fmt(sw.saved_kg)} kg</span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No swaps apply to the materials in this set.</p>
          )}
        </div>
        <div>
          <header>
            <div>
              <h2>Project facts</h2>
              <p className="sub">Things the drawings don&apos;t say.</p>
            </div>
          </header>
          <div className="facts">
            <label>
              Jurisdiction
              <select value={facts.jurisdiction} onChange={(e) => setFacts({ ...facts, jurisdiction: e.target.value })}>
                {JURISDICTIONS.map((j) => (
                  <option key={j} value={j}>
                    {j || "Not set"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Floor area for per-m² figures
              <span className="row">
                <CommitInput value={facts.area} placeholder={fmt(R.floor_area_m2)} onCommit={setArea} className="field" /> m²
              </span>
              <span className="help">Leave empty to use {fmt(R.floor_area_m2)} m² ({R.area_source}).</span>
            </label>
            <label>
              Screw pile length
              <span className="row">
                <CommitInput value={facts.pile} onCommit={setPile} className="field" /> m
              </span>
              <span className="help">Set by the pile supplier after the soil test. {R.pile_length_m} m is used until you enter it.</span>
            </label>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="plans-h">
        <header>
          <div>
            <h2 id="plans-h">What was measured</h2>
            <p className="sub">The outline and walls the quantities came from, drawn over the plan.</p>
          </div>
        </header>
        {R.plans.length ? (
          <>
            <div className="tabs" role="tablist">
              {R.plans.map((p, i) => (
                <button key={i} role="tab" aria-selected={i === floorTab} onClick={() => setFloorTab(i)}>
                  {p.floor} floor
                </button>
              ))}
            </div>
            <PlanView plan={R.plans[Math.min(floorTab, R.plans.length - 1)]} setName={R.name} />
          </>
        ) : (
          <p className="muted">No floor plan could be measured in this set, so areas came from the drawing text. See the gap report.</p>
        )}
      </section>

      <section className="section">
        <details className="more">
          <summary>
            Sheets in this set ({R.sheets.length}, {R.sheets.filter((x) => used.has(x.sheet_no)).length} used for quantities)
          </summary>
          <ul className="sheets">
            {R.sheets.map((x, i) => (
              <li key={i} className={used.has(x.sheet_no) ? "used" : ""}>
                <b>{x.sheet_no}</b>
                {x.title}
              </li>
            ))}
          </ul>
        </details>
        <details className="more">
          <summary>How it was read ({R.notes.length} notes)</summary>
          <ul className="notes">
            {R.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </details>
        <details className="more">
          <summary>Not counted ({R.not_counted.length})</summary>
          <p className="muted" style={{ marginTop: "var(--space-2)" }}>Thin films, unnamed finishes and items with no size on the drawings.</p>
          <ul className="notes">
            {R.not_counted.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </details>
      </section>
    </>
  );
}
