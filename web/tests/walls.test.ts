import { describe, expect, it } from "vitest";
import { rowKg } from "@/lib/carbon";
import type { Plan, Report } from "@/lib/types";
import { choices, groupLength, pickRatios, wallGroups, withWallEdits } from "@/lib/walls";
import { report } from "./fixture";

// two walls on the main floor plan, rows for each wall type
function withPlan(): Report {
  const r = report();
  r.boq = [
    { category: "Exterior walls", assembly: "W1", item: "cladding", qty: 100, unit: "m2", material: "vinyl", kgco2e: 500, status: "assumed", floor: "Main" },
    { category: "Exterior walls", assembly: "W1", item: "cladding", qty: 80, unit: "m2", material: "vinyl", kgco2e: 400, status: "assumed", floor: "Second" },
    { category: "Interior walls", assembly: "P1", item: "gypsum", qty: 40, unit: "m2", material: "gypsum", kgco2e: 120, status: "measured", floor: "Main" },
  ];
  r.swaps = [];
  const plan: Plan = {
    image: "", width: 100, height: 100, outline: [], faces: [], title: "", floor: "MAIN",
    perimeter_m: 40, floor_area_m2: 100, height_m: 2.5, height_source: "", interior_m: 16,
    interior_by_type_m: { P1: 16 },
    walls: [
      { id: "0-0", kind: "exterior", type: "W1", line: [0, 0, 10, 0], length_m: 10 },
      { id: "0-1", kind: "exterior", type: "W1", line: [10, 0, 10, 10], length_m: 10 },
      { id: "0-2", kind: "interior", type: "P1", line: [5, 0, 5, 10], length_m: 4, thickness_mm: 121 },
    ],
  };
  r.plans = [plan];
  r.range = {
    low_kg: 0, high_kg: 0, fixed_kg: 0,
    lines: [
      { row: 0, item: "cladding", role: "cladding", kg: 500, low: ["vinyl siding", 500], high: ["steel siding", 1000] },
      { row: 1, item: "cladding", role: "cladding", kg: 400, low: ["vinyl siding", 400], high: ["steel siding", 800] },
    ],
  };
  return r;
}

describe("walls", () => {
  it("groups walls with the rows of their type on that floor", () => {
    const g = wallGroups(withPlan(), 0);
    expect(g.map((x) => x.key)).toEqual(["0|exterior", "0|interior|P1"]);
    expect(g[0].rows).toEqual([0]); // second floor row stays out
    expect(g[1].rows).toEqual([2]);
    expect(g[0].length_m).toBe(40);
  });

  it("rescales the group's rows when a wall changes length", () => {
    const r = withPlan();
    const qty = r.boq.map((x) => x.qty);
    const out = withWallEdits(r, qty, { "0-0": 0 }); // 40 m -> 30 m
    expect(out[0]).toBeCloseTo(75);
    expect(out[1]).toBe(80);
    expect(out[2]).toBe(40);
    expect(groupLength(wallGroups(r, 0)[0], { "0-0": 20 })).toBe(50);
  });

  it("applies a picked product to the same layer on every floor", () => {
    const r = withPlan();
    expect(choices(r).get(0)?.options.map((o) => o.name)).toEqual(["vinyl siding", "steel siding"]);
    const ratios = pickRatios(r, { "W1|cladding": "steel siding" });
    expect(ratios).toEqual({ 0: 2, 1: 2 });
    const kg = rowKg(r, r.boq.map((x) => x.qty), {}, true, ratios);
    expect(kg[0]).toBeCloseTo(1000);
    expect(kg[1]).toBeCloseTo(800);
  });
});
