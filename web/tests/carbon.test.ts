import { describe, expect, it } from "vitest";
import { boqCsv, rowKg, summarize, withFloorArea, withPileLength } from "@/lib/carbon";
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
});
