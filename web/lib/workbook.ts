// The Excel workbook an energy advisor hands on: summary and city limits, the
// contribution analysis by building element and material (what Toronto GHG 3.1 asks
// for), every material row with its sheet and page, and the lower-carbon alternatives.
// Same numbers as the screen: edits, swaps and picks included.

import { lifeCycle, rowKg, shownStatus, swapCost } from "./carbon";
import type { Backing } from "./confirm";
import type { Limit } from "./prefs";
import { dwellings } from "./dwellings";
import { elementIn, elementsFor } from "./elements";
import { FAMILIES, familyOf } from "./families";
import { floorOf } from "./floors";
import { checkTargets, resultText } from "./targets";
import type { ActiveSwaps, Facts, Report, Status } from "./types";
import { type Cell, type Sheet, xlsx } from "./xlsx";

const b = (v: string): Cell => ({ v, s: "bold" });
const int = (v: number): Cell => ({ v: Math.round(v), s: "int" });
const pct = (v: number): Cell => ({ v, s: "pct" });

interface Input {
  report: Report;
  qty: number[];
  active: ActiveSwaps;
  facts: Facts;
  picks?: Record<number, number>;
  stagesOn?: Set<string>;
  backing?: Backing[]; // who stands behind each row (lib/confirm.ts)
  limits?: Limit[]; // the builder's own limits, from Settings
  date?: string; // yyyy-mm-dd, for tests
}

export function workbookSheets({ report: R, qty, active, facts, picks = {}, stagesOn, date, backing, limits }: Input): Sheet[] {
  const kg = rowKg(R, qty, active, true, picks);
  const total = kg.reduce((a, x) => a + x, 0);
  const area = +facts.area || R.floor_area_m2;
  const units = dwellings(facts.units, R.name, R.dwellings);
  const stages = lifeCycle(R, qty, total, area);
  const wholeLife = stages ? stages.reduce((a, s) => a + s.kg, 0) : null;
  const byStatus: Record<Status | "confirmed", number> = { measured: 0, inferred: 0, assumed: 0, confirmed: 0 };
  R.boq.forEach((row, i) => (byStatus[shownStatus(row.status, backing?.[i])] += kg[i]));
  const share = (v: number) => v / (total || 1);
  const today = date ?? new Date().toISOString().slice(0, 10);

  // Summary
  const summary: Cell[][] = [
    [b("Embodied carbon workbook")],
    ["Drawing set", `${R.name}.pdf`],
    ["Made with", `Carbon Ledger, engine version ${R.version}, ${today}`],
    ["Jurisdiction", facts.jurisdiction || "Not set"],
    ["Floor area (m²)", int(area), +facts.area ? "entered" : R.area_source || "measured"],
    ["Dwelling units", units.n, units.from === "drawings" ? `read from page ${units.page} of the drawings` : units.from === "name" ? "from the set name" : units.from === "entered" ? "entered" : "not entered, 1 used"],
    ["Screw pile length (m)", facts.pile],
    [],
    [b("Result"), b("Value"), b("Unit")],
    ["Embodied carbon, A1–A3", int(total), "kgCO₂e"],
    ["Intensity, A1–A3", area ? { v: total / area, s: "dec" } : "–", "kgCO₂e/m²"],
  ];
  if (units.n > 1) summary.push(["Per dwelling, A1–A3", int(total / units.n), "kgCO₂e"]);
  if (R.range && R.range.high_kg - R.range.low_kg >= 1)
    summary.push(["Range over open products, A1–A3", `${Math.round(R.range.low_kg).toLocaleString("en-CA")} to ${Math.round(R.range.high_kg).toLocaleString("en-CA")}`, "kgCO₂e, before edits and swaps"]);
  summary.push(
    ["Measured from drawings", pct(share(byStatus.measured))],
    ["Inferred from schedules and notes", pct(share(byStatus.inferred))],
    ["Not on the drawings, confirmed by the builder", pct(share(byStatus.confirmed))],
    ["Assumed", pct(share(byStatus.assumed))],
  );
  if (stages) {
    summary.push([], [b("Life cycle stage"), b("kgCO₂e"), b("kgCO₂e/m²"), b("Counted on screen")]);
    for (const s of stages) summary.push([`${s.id} ${s.label}`, int(s.kg), area ? { v: s.kg / area, s: "dec" } : "–", stagesOn ? (stagesOn.has(s.id) ? "yes" : "no") : "yes"]);
    summary.push([b("A1–C4 whole life (module D not counted)"), { v: Math.round(wholeLife!), s: "bold-int" }, area ? { v: wholeLife! / area, s: "dec" } : "–"]);
  }
  summary.push([], [b("Carbon limit"), b("Stages"), b("Limit, kgCO₂e/m²"), b("This design"), b("Result"), b("Source")]);
  for (const r of checkTargets(total, wholeLife, area, limits)) {
    const t = r.target;
    summary.push([
      `${t.place}: ${t.name}`,
      t.scope.replace("-", "–"),
      t.limit,
      r.value == null ? "–" : { v: r.value, s: "dec" },
      resultText(r),
      t.own ? t.source.title : `${t.source.title}, ${t.source.section}. ${t.source.url} (read ${t.source.checked})`,
    ]);
  }
  summary.push(["Cities divide by heated floor area; check the floor area above matches their rule."]);

  // Contribution analysis
  const contrib: Cell[][] = [[b(R.kind === "list" ? "By group" : "By building element"), b("kgCO₂e"), b("kgCO₂e/m²"), b("Share")]];
  const byEl = new Map<string, number>();
  R.boq.forEach((row, i) => {
    const e = elementIn(R, row.category).label;
    byEl.set(e, (byEl.get(e) ?? 0) + kg[i]);
  });
  for (const label of [...elementsFor(R).map((e) => e.label), "Other"]) {
    const v = byEl.get(label);
    if (v) contrib.push([label, int(v), area ? { v: v / area, s: "dec" } : "–", pct(share(v))]);
  }
  contrib.push([b("Total"), { v: Math.round(total), s: "bold-int" }, area ? { v: total / area, s: "dec" } : "–", pct(1)], []);
  contrib.push([b("By material"), b("kgCO₂e"), b("kgCO₂e/m²"), b("Share")]);
  const byFam = new Map<string, number>();
  R.boq.forEach((row, i) => {
    const f = familyOf(row.material).label;
    byFam.set(f, (byFam.get(f) ?? 0) + kg[i]);
  });
  for (const f of FAMILIES) {
    const v = byFam.get(f.label);
    if (v) contrib.push([f.label, int(v), area ? { v: v / area, s: "dec" } : "–", pct(share(v))]);
  }
  contrib.push([], [b("By assembly"), b("Part"), b("kgCO₂e"), b("Share")]);
  const byAsm = new Map<string, { cat: string; kg: number }>();
  R.boq.forEach((row, i) => {
    const k = `${row.assembly}\u0000${row.category}`;
    const cur = byAsm.get(k) ?? { cat: row.category, kg: 0 };
    cur.kg += kg[i];
    byAsm.set(k, cur);
  });
  for (const [k, v] of [...byAsm.entries()].sort((x, y) => y[1].kg - x[1].kg)) contrib.push([k.split("\u0000")[0], v.cat, int(v.kg), pct(share(v.kg))]);

  // Materials
  const head = ["Element", "Part", "Assembly", "Item", "Quantity", "Unit", "Material", "kgCO₂e", "Basis", "Edited", "Floor", "Sheets", "PDF pages", "How measured", "EPD / factor", "Note"];
  const materials: Cell[][] = [head.map(b)];
  R.boq.forEach((row, i) =>
    materials.push([
      elementIn(R, row.category).label,
      row.category,
      row.assembly,
      row.item,
      { v: qty[i], s: "dec" },
      row.unit,
      row.material,
      int(kg[i]),
      shownStatus(row.status, backing?.[i]),
      qty[i] !== row.qty ? `drawings: ${+row.qty.toFixed(3)}` : "",
      floorOf(R, i),
      row.sheets,
      (row.pages ?? []).join(" "),
      row.source,
      row.factor,
      row.note,
    ]),
  );

  // Alternatives
  const alts: Cell[][] = [[b("Swap"), b("Carbon change, kgCO₂e"), b("Share of total"), b("Material cost change, CAD"), b("Ticked"), b("EPD"), b("Cost basis")]];
  for (const sw of R.swaps) {
    const c = swapCost(R, sw, qty);
    alts.push([
      sw.label.replace(/->/g, "→"),
      int(-sw.saved_kg),
      pct(-sw.saved_pct),
      c == null ? "no price on file" : int(c),
      active[sw.group] === sw.id ? "yes" : "",
      sw.factor,
      sw.cost ? `${sw.cost.basis}. ${sw.cost.sources.join("; ")}` : "",
    ]);
  }
  if (!R.swaps.length) alts.push(["No swaps found for this drawing set."]);

  // Assumptions and sources
  const notes: Cell[][] = [[b("Not on the drawings")]];
  for (const g of R.gaps) notes.push([g.lost, g.action || "not counted", g.reason]);
  if (!R.gaps.length) notes.push(["None"]);
  notes.push([], [b("Not counted")]);
  for (const n of R.not_counted) notes.push([n]);
  notes.push([], [b("Method notes")]);
  for (const n of R.notes) notes.push([n]);
  if (R.stages) {
    notes.push([], [b("Life cycle rates"), b("Value"), b("Unit"), b("Source")]);
    for (const x of R.stages.rates) notes.push([`${x.stage}: ${x.what}`, x.value, x.unit, [x.source, x.note].filter(Boolean).join(". ")]);
  }

  return [
    { name: "Summary", widths: [44, 18, 18, 16, 22, 90], rows: summary },
    { name: "Contribution", widths: [36, 22, 14, 10], rows: contrib },
    { name: "Materials", widths: [18, 22, 14, 36, 12, 7, 22, 10, 10, 18, 14, 14, 10, 48, 40, 40], rows: materials },
    { name: "Alternatives", widths: [44, 20, 14, 24, 8, 40, 60], rows: alts },
    { name: "Assumptions", widths: [70, 20, 14, 70], rows: notes },
  ];
}

export function workbook(input: Input): Uint8Array {
  return xlsx(workbookSheets(input));
}
