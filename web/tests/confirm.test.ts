import { describe, expect, it } from "vitest";
import { backing, counted, openItems, sheetUse, shares } from "@/lib/confirm";
import type { BoqRow, PileType, Report } from "@/lib/types";

const row = (over: Partial<BoqRow>): BoqRow => ({ category: "Roof", assembly: "R1", item: "ROOFING PLACEHOLDER", qty: 10, unit: "m2", material: "steel_roofing", kgco2e: 100, status: "assumed", ...over });
const pile: PileType = {
  id: "P1", label: "Pf 0-50 kN", count: 4, load_kN: 50, od_mm: 219.1, wall_mm: 6.71, length_m: 6, helices: 1, helix_mm: 356, helix_t_mm: 12.7, kg_each: 217,
  from: { length_m: "assumed", helices: "assumed", helix_mm: "assumed", od_mm: "drawings", wall_mm: "drawings", helix_t_mm: "page 21" }, row: 2,
};
const report = (boq: BoqRow[], over: Partial<Report> = {}): Report =>
  ({ version: 24, name: "x", module: "A1-A3", total_kg: 0, floor_area_m2: 0, intensity: null, assumed_share: 0, gaps: [], pile_length_m: 6, area_source: "", sheets: [], categories: {}, boq, swaps: [], notes: [], not_counted: [], plans: [], ...over });
const none = { picks: {}, piles: {}, confirmed: [] };

describe("who stands behind each row", () => {
  const R = report([
    row({ status: "measured", item: "Grade beam" }),
    row({}),
    row({ item: "pile shafts + helices, P1", pile_type: "P1", note: "length 6 m NOT ON DRAWINGS" }),
    row({ item: "WB01 WINDOW", assembly: "", note: "frame not on drawings: PVC assumed", ask: { key: "window_frame", question: "What are the window frames made of?", default: "PVC", unit: null } }),
    row({ item: "WA01 WINDOW", assembly: "", note: "frame not on drawings: PVC assumed", ask: { key: "window_frame", question: "What are the window frames made of?", default: "PVC", unit: null } }),
  ], { piles: [pile] });

  it("leaves an unanswered assumed row assumed and a measured row with the drawings", () => {
    expect(backing(R, none)).toEqual(["drawings", "assumed", "assumed", "assumed", "assumed"]);
  });

  it("counts a row as the builder's once its open value is confirmed", () => {
    expect(backing(R, { ...none, confirmed: ["window_frame"] })).toEqual(["drawings", "assumed", "assumed", "yours", "yours"]);
  });

  it("counts a row as the builder's once a product is picked for it", () => {
    expect(backing(R, { ...none, picks: { 1: 0.4 } })[1]).toBe("yours");
  });

  it("counts a pile row as the builder's only when every assumed size is entered", () => {
    expect(backing(R, { ...none, piles: { P1: { length_m: 7.5 } } })[2]).toBe("assumed");
    expect(backing(R, { ...none, piles: { all: { length_m: 7.5 }, P1: { helices: 2, helix_mm: 406 } } })[2]).toBe("yours");
  });

  it("counts a row the account's usual build decided as the builder's", () => {
    const P = report([row({ status: "inferred", item: "ROOFING", note: "asphalt shingles from account default (drawings leave it open)" }), row({ status: "inferred", item: "studs" })], { profile: { name: "account default", changed: ["ROOFING"] } });
    expect(backing(P, none)).toEqual(["yours", "drawings"]);
  });

  it("lists what is still open, one line per question, biggest first", () => {
    const kg = [500, 100, 300, 20, 30];
    const open = openItems(R, backing(R, none), kg);
    expect(open.map((o) => [o.key, o.rows, o.kg])).toEqual([
      ["piles", [2], 300],
      ["not on the drawings", [1], 100],
      ["window_frame", [3, 4], 50],
    ]);
    expect(open[2].question).toBe("What are the window frames made of?");
    expect(open[2].used).toBe("PVC");
    expect(open[0].question).toMatch(/not on drawings/i);
    expect(openItems(R, backing(R, { ...none, confirmed: ["window_frame"] }), kg).find((o) => o.key === "window_frame")?.done).toBe(true);
  });

  it("adds up the shares", () => {
    expect(shares(backing(R, { ...none, confirmed: ["window_frame"] }), [500, 100, 300, 20, 30])).toEqual({ drawings: 500, yours: 50, assumed: 400 });
  });

  it("leaves out what is not on the drawings until the builder answers it", () => {
    expect(counted([10, 10, 10, 10, 10], backing(R, { ...none, confirmed: ["window_frame"] }))).toEqual([10, 0, 0, 10, 10]);
  });

  it("says which sheets of the set feed a number and which do not", () => {
    const S = report([row({ pages: [3, 11] }), row({ pages: [11] })], {
      sheets: [{ sheet_no: "A000", title: "COVER SHEET", page: 2 }, { sheet_no: "A003", title: "ASSEMBLIES", page: 3 }, { sheet_no: "A101", title: "MAIN FLOOR PLAN", page: 11 }],
    });
    const use = sheetUse(S);
    expect(use.used.map((x) => [x.sheet_no, x.rows])).toEqual([["A003", 1], ["A101", 2]]);
    expect(use.unused.map((x) => x.sheet_no)).toEqual(["A000"]);
  });
});
