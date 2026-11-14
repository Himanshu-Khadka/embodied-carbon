"use client";

import type { StageLine } from "@/lib/carbon";
import { fmt } from "@/lib/format";
import type { Stages } from "@/lib/types";

// A1-A3 (the headline) and the stages after it, EN 15978 modules. Every rate
// has its source in the tip and in the appendix list.

const PER_ROW: Record<string, string> = {
  "A1-A3": "Product EPD factors; see each row's source in the materials table.",
  A5: "Site waste % per material (RICS 2nd ed.): wasted material is made, delivered and disposed of.",
  B4: "Parts that wear out before the building are made again: roofing, cladding and windows 30 years, doors 20, gypsum and interior walls 30 (RICS). Future factors not lowered.",
  "C1-C4": "End-of-life route per material (RICS 2nd ed.). Fossil carbon only, like A1–A3.",
};

export function stageTip(st: Stages, id: string): string {
  const first = id.split("-")[0];
  const rates = st.rates
    .filter((r) => r.stage.split(" ").some((s) => s === id || s === first || (id === "C1-C4" && s.startsWith("C"))))
    .map((r) => `${r.what} ${r.value} ${r.unit}: ${r.source}`);
  return [PER_ROW[id], ...rates].filter(Boolean).join(" · ");
}

export function StagesTable({ stages, lines, area }: { stages: Stages; lines: StageLine[]; area: number }) {
  const total = lines.reduce((a, s) => a + s.kg, 0);
  return (
    <section>
      <h2>Life cycle stages</h2>
      <table className="plain stages">
        <thead>
          <tr>
            <th>Stage</th>
            <th></th>
            <th className="r num">kgCO₂e</th>
            <th className="r num">kgCO₂e/m²</th>
            <th className="r num">Share</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((s) => (
            <tr key={s.id}>
              <td className="code">{s.id.replace("-", "–")}</td>
              <td>
                <span className="tip" data-tip={stageTip(stages, s.id)}>
                  {s.label}
                </span>
                {s.id !== "A1-A3" && <span className="muted"> · default rates</span>}
              </td>
              <td className="r num">{fmt(s.kg)}</td>
              <td className="r num">{area ? fmt(s.kg / area) : "–"}</td>
              <td className="r num">{fmt((100 * s.kg) / (total || 1))}%</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="code">A1–C4</td>
            <td>Whole life</td>
            <td className="r num">
              <b>{fmt(total)}</b>
            </td>
            <td className="r num">{area ? fmt(total / area) : "–"}</td>
            <td className="r num">100%</td>
          </tr>
        </tfoot>
      </table>
      <p className="muted small">
        A1–A3 stays the headline. Module D (recycling credits) not counted.
        {stages.not_estimated_kg > 0 && ` No A4–C4 for ${fmt(stages.not_estimated_kg)} kgCO₂e of rough per-m² rows.`}
      </p>
    </section>
  );
}
