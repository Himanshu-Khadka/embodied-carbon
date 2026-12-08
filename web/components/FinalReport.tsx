"use client";

import { fmt, money, signed } from "@/lib/format";
import { arrows, note, tidy } from "@/lib/text";
import type { StageLine } from "@/lib/carbon";
import type { Report, Status } from "@/lib/types";
import { byRelevance, resultText, type TargetResult } from "@/lib/targets";
import { Donut, type Slice } from "./Donut";
import type { Stop } from "./FloorSlider";

// Two-page summary in the layout of a building performance report: page 1 the numbers,
// page 2 what they mean and what was assumed. Printed only (see .final-report in globals.css).

interface Props {
  report: Report;
  name: string;
  total: number;
  stages: StageLine[] | null; // A1-A3 then A4-C4; null on results before engine 21
  area: number;
  areaEdited: boolean;
  jurisdiction: string;
  targets: TargetResult[];
  dwellings: number;
  elements: Slice[];
  materials: Slice[];
  floors: Stop[]; // index 0 is the whole house
  byStatus: Record<Status, number>;
  yours: number; // kg behind the builder's own answers (lib/confirm.ts)
  assumed: number; // kg still assumed after those answers
  swaps: { label: string; factor: string; saved: number; cad: number | null }[]; // saved < 0: adds carbon
  saved: number; // net of all swaps; negative = swaps added carbon
  swapCad: number; // material price change of the priced swaps
  edits: number;
  top: { item: string; floor: string; kg: number; status: string }[]; // largest rows first
}

const noop = () => {};
const today = () => new Date().toISOString().slice(0, 10);

export function FinalReport(p: Props) {
  const R = p.report;
  const share = (v: number) => (100 * v) / (p.total || 1);
  const storeys = p.floors.slice(1).filter((f) => f.kg > 0);
  const maxFloor = Math.max(...storeys.map((f) => f.kg), 1);
  const readBy = R.engine === "hybrid" ? "Drawing rules, AI for gaps" : "Drawing rules";

  return (
    <div className="final-report" aria-hidden>
      <section className="fr-page">
        {p.jurisdiction && <p className="fr-region">{p.jurisdiction}</p>}
        <h1>{p.name}</h1>
        <p className="fr-intro">
          Cradle-to-gate (A1–A3) embodied carbon read from the drawing set {R.name}.pdf, with the quantities and material swaps
          as set in Carbon Ledger on {today()}. Results change with final material selections and suppliers. See page 2 for
          definitions and assumptions.
        </p>

        <div className="fr-facts">
          <dl>
            <dt>Location</dt>
            <dd>{p.jurisdiction || "Not set"}</dd>
            <dt>Floor area (m²)</dt>
            <dd className="num">
              {fmt(p.area)}
              {p.areaEdited && <span className="muted"> entered</span>}
            </dd>
            <dt>Floors read</dt>
            <dd>{storeys.filter((f) => f.label !== "Shared").map((f) => f.label).join(", ") || "Whole building"}</dd>
          </dl>
          <dl>
            <dt>Read by</dt>
            <dd>{readBy}</dd>
            <dt>Sheets read</dt>
            <dd className="num">{R.sheets.length}</dd>
            <dt>Life cycle stages</dt>
            <dd>{p.stages ? "A1–A3 headline, A1–C4 below" : "A1–A3"}</dd>
          </dl>
        </div>

        <h2>Embodied carbon</h2>
        <p className="fr-sub">A1–A3, by building element and by material</p>
        <div className="fr-charts">
          <Donut title="By building element" slices={p.elements} centre={{ value: fmt(p.total), unit: "kgCO₂e" }} onHover={noop} onPick={noop} />
          <Donut title="By material" slices={p.materials} centre={{ value: fmt(p.total), unit: "kgCO₂e" }} onHover={noop} onPick={noop} />
        </div>

        <div className="fr-cols">
          <table className="fr-kv">
            <tbody>
              <tr>
                <th>Total embodied carbon (kgCO₂e)</th>
                <td>{fmt(p.total)}</td>
              </tr>
              <tr>
                <th>Per floor area (kgCO₂e/m²)</th>
                <td>{p.area ? fmt(p.total / p.area) : "–"}</td>
              </tr>
              {p.dwellings > 1 && (
                <tr>
                  <th>Per dwelling, {p.dwellings} dwellings (kgCO₂e)</th>
                  <td>{fmt(p.total / p.dwellings)}</td>
                </tr>
              )}
              <tr>
                <th>Change from swaps (kgCO₂e)</th>
                <td>{p.swaps.length ? signed(-p.saved) : "–"}</td>
              </tr>
              <tr>
                <th>Measured from drawings</th>
                <td>{fmt(share(p.byStatus.measured))}%</td>
              </tr>
              <tr>
                <th>Worked out from schedules and notes</th>
                <td>{fmt(share(p.total - p.byStatus.measured - p.yours - p.assumed))}%</td>
              </tr>
              <tr>
                <th>Not on the drawings, confirmed by the builder</th>
                <td>{fmt(share(p.yours))}%</td>
              </tr>
              <tr>
                <th>Assumed</th>
                <td>{fmt(share(p.assumed))}%</td>
              </tr>
            </tbody>
          </table>
          <div>
            <h3>By floor (kgCO₂e)</h3>
            <table className="fr-floors">
              <tbody>
                {storeys.map((f) => (
                  <tr key={f.label}>
                    <th>{f.label}</th>
                    <td className="bar">
                      <span style={{ width: `${(100 * f.kg) / maxFloor}%` }} />
                    </td>
                    <td className="num">{fmt(f.kg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <h3 className="fr-top-h">Largest contributors</h3>
        <table className="fr-top">
          <thead>
            <tr>
              <th>Item</th>
              <th>Floor</th>
              <th>Basis</th>
              <th className="r">kgCO₂e</th>
              <th className="r">Share</th>
            </tr>
          </thead>
          <tbody>
            {p.top.map((t, i) => (
              <tr key={i}>
                <td>{tidy(t.item)}</td>
                <td>{t.floor}</td>
                <td>{t.status}</td>
                <td className="r num">{fmt(t.kg)}</td>
                <td className="r num">{fmt(share(t.kg), 1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Foot />
      </section>

      <section className="fr-page">
        <h1 className="fr-h1-small">Definitions &amp; assumptions</h1>
        <dl className="fr-defs">
          <dt>Embodied carbon, A1–A3</dt>
          <dd>
            Greenhouse gas emissions from raw material supply, transport to the factory and manufacturing of the building
            materials, in kilograms of CO₂ equivalent.
            {p.stages
              ? " The headline figures are A1–A3; the stages after it are listed below."
              : " Construction (A4–A5), use (B), operational energy and end of life (C) are not included."}
          </dd>
          {p.stages && R.stages && (
            <>
              <dt>Life cycle stages</dt>
              <dd>
                {p.stages.map((s) => (
                  <span key={s.id} className="fr-line">
                    {s.id.replace("-", "–")} {s.label.toLowerCase()}: {fmt(s.kg)} kgCO₂e
                  </span>
                ))}
                <span className="fr-line">
                  <b>
                    Total of the stages above ({p.stages.map((s) => s.id.replace("-", "–")).join(", ")}):{" "}
                    {fmt(p.stages.reduce((a, s) => a + s.kg, 0))} kgCO₂e
                  </b>
                </span>
                A4–C4 use published default rates: truck transport (US EPA 2025), site waste, service lives over a{" "}
                {R.stages.study_period_years}-year study period, site work, demolition and end-of-life routes (RICS Whole Life
                Carbon Assessment, 1st and 2nd editions). Operational energy (B6) and recycling credits (module D) are not
                included.
              </dd>
            </>
          )}
          <dt>City limits</dt>
          <dd>
            {(() => {
              const { local, other } = byRelevance(p.targets, p.jurisdiction);
              return (local.length ? local : [...local, ...other]).map((r) => (
                <span key={r.target.id} className="fr-line">
                  {r.target.place}, {r.target.name} ({r.target.scope.replace("-", "–")}): limit {r.target.limit} kgCO₂e/m²
                  {r.value != null && `, this design ${fmt(r.value)}`}. <b>{resultText(r)}.</b> Source: {r.target.own ? "your own limit" : `${r.target.source.title}, ${r.target.source.section}`}.
                </span>
              ));
            })()}
            Cities divide by heated floor area; the floor area below is the one used here.
          </dd>
          <dt>Floor area</dt>
          <dd>
            {p.areaEdited ? "Entered by the user." : `Read from the drawings (${R.area_source || "plans"}).`} Used for kgCO₂e/m².
          </dd>
          <dt>Quantities</dt>
          <dd>
            Measured: taken from lines and areas on the plans. Inferred: from schedules, sections and general notes. Assumed:
            not on the drawings; a typical value was used and the reason is listed with the row.
            {p.edits > 0 && ` ${p.edits} quantit${p.edits > 1 ? "ies were" : "y was"} changed by the user from the drawing value.`}
          </dd>
          <dt>Emission factors</dt>
          <dd>
            Each material is multiplied by an A1–A3 factor from a product-specific or industry-average Environmental Product
            Declaration (EPD). The EPD for every row is listed in the materials table of the full report.
          </dd>
          <dt>Swaps applied</dt>
          <dd>
            {p.swaps.length
              ? p.swaps.map((s, i) => (
                  <span key={i} className="fr-line">
                    {arrows(s.label)}: {s.saved >= 0 ? "lowers" : "raises"} carbon by {fmt(Math.abs(s.saved))} kgCO₂e
                    {s.cad != null ? `, material ${money(s.cad)}` : ", no price on file"} ({s.factor})
                  </span>
                ))
              : "None. The results use the materials shown on the drawings."}
            {p.swaps.length > 0 &&
              ` Prices are retail material prices checked 2026-11-14 (no labour); net ${money(p.swapCad)}.`}
          </dd>
          <dt>Not on the drawings</dt>
          <dd>
            {R.gaps.length
              ? R.gaps.map((g, i) => (
                  <span key={i} className="fr-line">
                    {g.lost} ({g.action || "not counted"})
                  </span>
                ))
              : "Nothing missing."}
          </dd>
          {R.not_counted.length > 0 && (
            <>
              <dt>Not counted</dt>
              <dd>{R.not_counted.map(tidy).join("; ")}. Each is under 1% of the total.</dd>
            </>
          )}
          {R.notes.length > 0 && (
            <>
              <dt>Method</dt>
              <dd>
                {R.notes.map((n, i) => (
                  <span key={i} className="fr-line">
                    {note(n)}
                  </span>
                ))}
              </dd>
            </>
          )}
          {R.ai_reason && (
            <>
              <dt>AI use</dt>
              <dd>
                {R.ai_reason.replace(/\.?$/, ".")}
                {R.api && ` Cost $${R.api.cost_usd.toFixed(3)}.`}
              </dd>
            </>
          )}
        </dl>
        <p className="fr-close">
          Prepared with Carbon Ledger from the uploaded drawing set. The full materials list with sheet and page references is
          in the full report and CSV export.
        </p>
        <Foot />
      </section>
    </div>
  );
}

function Foot() {
  return (
    <footer className="fr-foot">
      <span>Carbon Ledger: Embodied Carbon Report</span>
      <span>{today()}</span>
    </footer>
  );
}
