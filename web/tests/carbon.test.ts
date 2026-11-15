import { describe, expect, it } from "vitest";
import { boqCsv, rowKg, summarize, withFloorArea, withPileLength, lifeCycle, swapCost, swapsCost } from "@/lib/carbon";
import { report } from "./fixture";

describe("carbon maths", () => {
  it("adds up to the engine's total when nothing is edited", () => {
    const r = report();
    const s = summarize(r, r.boq.map((x) => x.qty), {}, false);
    expect(s.total).toBeCloseTo(1600, 0);
    expect(s.saved).toBe(0);
    expect(s.byStatus.assumed).toBeCloseTo(400, 0);
  });

  it("scales a row with its edited quantity", () => {
    const r = report();
    expect(rowKg(r, [5, 10, 12], {})[0]).toBe(500); // kg_per_unit
    expect(rowKg(r, [10, 10, 12], {})[1]).toBe(100); // pro rata
  });

  it("applies a swap and counts the saving", () => {
    const r = report();
    const s = summarize(r, r.boq.map((x) => x.qty), { xps: "xps_eps" }, false);
    expect(s.kg[1]).toBe(50);
    expect(s.saved).toBeCloseTo(150);
    expect(s.swapped.has(1)).toBe(true);
  });

  it("groups by assembly when asked", () => {
    const r = report();
    const s = summarize(r, r.boq.map((x) => x.qty), {}, true);
    expect(s.groups[0][0]).toBe("F1 · Concrete");
  });

  it("scales only pile shafts with pile length", () => {
    const r = report();
    expect(withPileLength(r, [10, 20, 12], 9)).toEqual([10, 20, 18]);
    expect(withPileLength(r, [10, 20, 12], -1)).toEqual([10, 20, 12]);
  });

  it("scales the rough estimate with floor area", () => {
    const r = report();
    r.boq[0].material = "benchmark";
    expect(withFloorArea(r, [10, 20, 12], 150)[0]).toBe(150);
    expect(withFloorArea(r, [150, 20, 12], 0)[0]).toBe(10);
  });

  it("writes a CSV with edits marked and the total", () => {
    const r = report();
    const csv = boqCsv(r, [5, 20, 12], {}, { jurisdiction: "", area: "", pile: 6 });
    const lines = csv.split("\n");
    expect(lines[0]).toMatch(/^category,assembly,item/);
    expect(lines[1]).toContain('"yes (drawings: 10.000)"');
    expect(lines.at(-1)).toBe('"total kgCO2e A1-A3","1100"');
    expect(csv).toContain('"jurisdiction","not entered"');
  });

  it("adds A4-C4 from edited quantities and floor area", () => {
    const r = report();
    r.boq[0].stages = { A4: 6, A5: 20, B4: 0, C: 16, life_years: 60, replacements: 0, basis: "" };
    r.boq[1].stages = { A4: 1, A5: 2, B4: 10, C: 3, life_years: 30, replacements: 1, basis: "" };
    r.stages = {
      study_period_years: 60,
      modules: [
        { id: "A1-A3", label: "Materials", kg: 1600 },
        { id: "A4", label: "Transport to site", kg: 0 },
        { id: "A5", label: "Construction", kg: 0 },
        { id: "B4", label: "Replacements over 60 years", kg: 0 },
        { id: "C1-C4", label: "End of life", kg: 0 },
      ],
      total_kg: 0, site_kg_per_m2: 40, demolition_kg_per_m2: 3.4,
      not_estimated_kg: 400, not_estimated: ["steel_pipe"], module_d: "", rates: [],
    };
    const qty = r.boq.map((b) => b.qty);
    qty[1] = 40; // XPS doubled
    const kg = Object.fromEntries(lifeCycle(r, qty, 1600, 100)!.map((s) => [s.id, s.kg]));
    expect(kg["A1-A3"]).toBe(1600);
    expect(kg.A4).toBeCloseTo(10 * 6 + 40 * 1);
    expect(kg.A5).toBeCloseTo(10 * 20 + 40 * 2 + 40 * 100);
    expect(kg.B4).toBeCloseTo(400);
    expect(kg["C1-C4"]).toBeCloseTo(160 + 120 + 340);
    expect(lifeCycle(report(), qty, 1600, 100)).toBeNull();
  });

  it("scales a swap's price change with the edited quantity", () => {
    const r = report();
    r.swaps[0].cost = { before_cad: 100, after_cad: 40, change_cad: -60, rows: [[1, -60]], basis: "", sources: [] };
    const qty = r.boq.map((b) => b.qty);
    expect(swapCost(r, r.swaps[0], qty)).toBe(-60);
    qty[1] = 40; // XPS doubled
    expect(swapCost(r, r.swaps[0], qty)).toBe(-120);
    expect(swapsCost(r, qty, { xps: "xps_eps" })).toEqual({ cad: -120, unpriced: 0 });
    r.swaps[0].cost = null;
    expect(swapsCost(r, qty, { xps: "xps_eps" })).toEqual({ cad: 0, unpriced: 1 });
  });

  it("reports a swap that adds carbon as a negative saving", () => {
    const r = report();
    r.swaps[0].rows = [[1, 260]]; // XPS row 200 -> 260
    const s = summarize(r, r.boq.map((b) => b.qty), { xps: "xps_eps" }, false);
    expect(s.saved).toBeCloseTo(-60);
  });
});
