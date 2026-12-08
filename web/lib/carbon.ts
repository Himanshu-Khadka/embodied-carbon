// The maths the page does in the browser: edited quantities, swaps, CSV.
// The engine measures; this only rescales its rows.

import { FAMILIES, type Family, familyOf } from "./families";
import { floorOf } from "./floors";
import type { ActiveSwaps, Facts, Report, Status, Swap } from "./types";
import type { Backing } from "./confirm";

/** kgCO2e of each BoQ row with edited quantities and (optionally) active swaps.
 * `picks` (row -> multiplier) are products chosen for layers the drawings leave
 * open; a pick replaces the product, so a swap on the same row is ignored. */
export function rowKg(r: Report, qty: number[], active: ActiveSwaps, withSwaps = true, picks: Record<number, number> = {}): number[] {
  const swapAfter: Record<number, number> = {};
  if (withSwaps)
    for (const s of r.swaps)
      if (active[s.group] === s.id)
        for (const [i, kg] of s.rows) swapAfter[i] = kg / r.boq[i].kgco2e;
  for (const [i, f] of Object.entries(picks)) swapAfter[+i] = f;
  return r.boq.map((row, i) => {
    const base =
      row.kg_per_unit != null
        ? qty[i] * row.kg_per_unit
        : row.qty
          ? (row.kgco2e * qty[i]) / row.qty
          : row.kgco2e;
    return base * (swapAfter[i] ?? 1);
  });
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function summarize(r: Report, qty: number[], active: ActiveSwaps, byAssembly: boolean, picks: Record<number, number> = {}) {
  const kg = rowKg(r, qty, active, true, picks);
  const total = sum(kg);
  const before = sum(rowKg(r, qty, active, false, picks));
  const cats: Record<string, number> = {};
  const groups: Record<string, number> = {};
  const byStatus: Record<Status, number> = { measured: 0, inferred: 0, assumed: 0 };
  r.boq.forEach((row, i) => {
    cats[row.category] = (cats[row.category] ?? 0) + kg[i];
    const g = byAssembly ? `${row.assembly} · ${row.category}` : row.category;
    groups[g] = (groups[g] ?? 0) + kg[i];
    byStatus[row.status] = (byStatus[row.status] ?? 0) + kg[i];
  });
  const swapped = new Set<number>();
  for (const s of r.swaps) if (active[s.group] === s.id) s.rows.forEach(([i]) => i in picks || swapped.add(i));
  const byValue = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]);
  return {
    kg,
    total,
    before,
    saved: before - total, // swaps only (edits move both); negative = swaps added carbon
    cats: byValue(cats),
    groups: byValue(groups),
    byStatus,
    swapped,
  };
}

/** Pile shafts scale with length; cap plates don't. */
export function withPileLength(r: Report, qty: number[], metres: number): number[] {
  if (!(metres > 0)) return qty;
  return r.boq.map((row, i) =>
    row.material === "steel_pipe" ? (row.qty * metres) / r.pile_length_m : qty[i],
  );
}

/** The rough per-m² estimate scales with the floor area. */
export function withFloorArea(r: Report, qty: number[], area: number): number[] {
  return r.boq.map((row, i) => (row.material === "benchmark" ? (area > 0 ? area : row.qty) : qty[i]));
}

/** CAD change of one swap at the edited quantities; null when a product has no price. */
export function swapCost(r: Report, sw: Swap, qty: number[]): number | null {
  if (!sw.cost) return null;
  return sw.cost.rows.reduce((a, [i, cad]) => a + (r.boq[i].qty ? (cad * qty[i]) / r.boq[i].qty : cad), 0);
}

/** Price change of the ticked swaps, and how many of them have no price. */
export function swapsCost(r: Report, qty: number[], active: ActiveSwaps): { cad: number; unpriced: number } {
  let cad = 0;
  let unpriced = 0;
  for (const sw of r.swaps)
    if (active[sw.group] === sw.id) {
      const c = swapCost(r, sw, qty);
      if (c == null) unpriced++;
      else cad += c;
    }
  return { cad, unpriced };
}

export interface StageLine {
  id: string;
  label: string;
  kg: number;
}

/** Whole-life stages: A1-A3 as shown (edits, swaps, picks) and A4-C4 from the
 * edited quantities and floor area. Swaps change A1-A3 only. Null before engine 21. */
export function lifeCycle(r: Report, qty: number[], a13: number, area: number): StageLine[] | null {
  const st = r.stages;
  if (!st) return null;
  const t = { A4: 0, A5: 0, B4: 0, C: 0 };
  r.boq.forEach((row, i) => {
    const s = row.stages;
    if (!s) return;
    t.A4 += s.A4 * qty[i];
    t.A5 += s.A5 * qty[i];
    t.B4 += s.B4 * qty[i];
    t.C += s.C * qty[i];
  });
  const kg: Record<string, number> = {
    "A1-A3": a13,
    A4: t.A4,
    A5: t.A5 + st.site_kg_per_m2 * area,
    B4: t.B4,
    "C1-C4": t.C + st.demolition_kg_per_m2 * area,
  };
  return st.modules.map((m) => ({ id: m.id, label: m.label, kg: kg[m.id] ?? m.kg }));
}

/** A row's status as shown: an assumed value the builder confirmed or answered is "confirmed". */
export function shownStatus(status: Status, backing?: Backing): Status | "confirmed" {
  return status === "assumed" && backing === "yours" ? "confirmed" : status;
}

export function boqCsv(r: Report, qty: number[], active: ActiveSwaps, facts: Facts, picks: Record<number, number> = {}, stagesOn?: Set<string>, backing?: Backing[]): string {
  const kg = rowKg(r, qty, active, true, picks);
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["category", "assembly", "item", "qty", "unit", "material", "kgco2e", "status", "edited", "floor", "sheets", "pdf pages", "source", "note", "factor"];
  const lines = [head.join(",")].concat(
    r.boq.map((row, i) =>
      [
        row.category, row.assembly, row.item, qty[i].toFixed(3), row.unit, row.material,
        kg[i].toFixed(1), shownStatus(row.status, backing?.[i]),
        backing?.[i] === "assumed" && qty[i] === 0 ? "left out: not on the drawings" : qty[i] !== row.qty ? `yes (drawings: ${row.qty.toFixed(3)})` : "",
        floorOf(r, i), row.sheets, (row.pages ?? []).join(" "), row.source, row.note, row.factor,
      ].map(cell).join(","),
    ),
  );
  lines.push(
    "",
    cell("Project facts"),
    ["jurisdiction", facts.jurisdiction || "not entered"].map(cell).join(","),
    ["floor area m2", +facts.area || `${r.floor_area_m2.toFixed(1)} (measured, outside face)`].map(cell).join(","),
    ["screw pile length m", facts.pile].map(cell).join(","),
    ["total kgCO2e A1-A3", sum(kg).toFixed(0)].map(cell).join(","),
  );
  const stages = lifeCycle(r, qty, sum(kg), +facts.area || r.floor_area_m2);
  if (stages) {
    for (const s of stages.slice(1)) lines.push([`kgCO2e ${s.id} (${s.label.toLowerCase()})`, s.kg.toFixed(0)].map(cell).join(","));
    lines.push(["total kgCO2e A1-C4 (module D not counted)", sum(stages.map((s) => s.kg)).toFixed(0)].map(cell).join(","));
    if (stagesOn) {
      const on = stages.filter((s) => stagesOn.has(s.id));
      lines.push([`total kgCO2e, ticked stages (${on.map((s) => s.id).join(" ")})`, sum(on.map((s) => s.kg)).toFixed(0)].map(cell).join(","));
    }
  }
  return lines.join("\n");
}

export interface Segment {
  family: Family;
  kg: number;
  rows: number[]; // BoQ row indexes
}

export interface Part {
  name: string;
  kg: number;
  rows: number[];
  segments: Segment[]; // in family order, empty ones left out
}

/** Carbon by building part (the BoQ category), each split by material family. */
export function parts(r: Report, kg: number[]): Part[] {
  const byPart = new Map<string, Part>();
  r.boq.forEach((row, i) => {
    let p = byPart.get(row.category);
    if (!p) byPart.set(row.category, (p = { name: row.category, kg: 0, rows: [], segments: [] }));
    p.kg += kg[i];
    p.rows.push(i);
    const fam = familyOf(row.material);
    let seg = p.segments.find((x) => x.family.id === fam.id);
    if (!seg) p.segments.push((seg = { family: fam, kg: 0, rows: [] }));
    seg.kg += kg[i];
    seg.rows.push(i);
  });
  const order = (f: Family) => FAMILIES.indexOf(f);
  for (const p of byPart.values()) p.segments.sort((a, b) => order(a.family) - order(b.family));
  return [...byPart.values()].sort((a, b) => b.kg - a.kg);
}

/** Carbon by material family, biggest first. */
export function families(r: Report, kg: number[]): { family: Family; kg: number; rows: number[] }[] {
  const out = new Map<string, { family: Family; kg: number; rows: number[] }>();
  r.boq.forEach((row, i) => {
    const fam = familyOf(row.material);
    const f = out.get(fam.id) ?? { family: fam, kg: 0, rows: [] };
    f.kg += kg[i];
    f.rows.push(i);
    out.set(fam.id, f);
  });
  return [...out.values()].sort((a, b) => b.kg - a.kg);
}
