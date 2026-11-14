import { describe, expect, it } from "vitest";
import { buildModel, metresPerPx, roofForm, roofHeight, roofTriangles } from "@/lib/model3d";
import type { Plan, Report } from "@/lib/types";
import { report } from "./fixture";

// 100 px square drawn clockwise on screen, 40 m round: 0.1 m per px, 10 m x 10 m
function plan(storey: string, height = 2.7, size = 100): Plan {
  return {
    image: "",
    width: 200,
    height: 200,
    outline: [
      [0, 0],
      [size, 0],
      [size, size],
      [0, size],
    ],
    faces: [],
    title: `${storey} plan`,
    floor: storey.toUpperCase(),
    storey,
    perimeter_m: (size / 100) * 40,
    floor_area_m2: 100,
    height_m: height,
    height_source: "",
    interior_m: 5,
    walls: [
      { id: `${storey}-0`, kind: "exterior", type: "W1", line: [0, 0, size, 0], length_m: 10 },
      { id: `${storey}-1`, kind: "interior", type: "P1", line: [50, 0, 50, 50], length_m: 5, thickness_mm: 140 },
    ],
  };
}

function house(plans: Plan[], slope = "6:12", rise = 6): Report {
  return { ...report(), plans, roof: { rise_per_12: rise, slope } };
}

describe("3D model from the takeoff", () => {
  it("scales the plan with the measured perimeter", () => {
    expect(metresPerPx(plan("Main"))).toBeCloseTo(0.1);
  });

  it("stacks storeys at the measured heights, bottom up", () => {
    const m = buildModel(house([plan("Second", 2.5), plan("Main", 3)]));
    const walls = m.parts.filter((p) => p.kind === "wall");
    expect(walls.filter((w) => w.storey === "Main").every((w) => w.y0 === 0)).toBe(true);
    expect(walls.filter((w) => w.storey === "Second").every((w) => w.y0 === 3)).toBe(true);
    const roof = m.parts.find((p) => p.kind === "roof")!;
    expect(roof.y0).toBeCloseTo(5.5);
    expect(m.parts.filter((p) => p.kind === "slab")).toHaveLength(2);
  });

  it("centres each floor and keeps walls in metres", () => {
    const m = buildModel(house([plan("Main")]));
    const ext = m.parts.find((p) => p.kind === "wall" && p.exterior);
    if (ext?.kind !== "wall") throw new Error("no wall");
    expect(ext.a).toEqual([-5, -5]);
    expect(ext.b).toEqual([5, -5]);
    // the outline is the outside face: the wall thickens towards the middle
    expect(ext.inward[1]).toBeGreaterThan(0);
    const int = m.parts.find((p) => p.kind === "wall" && !p.exterior);
    if (int?.kind !== "wall") throw new Error("no wall");
    expect(int.t).toBeCloseTo(0.14);
    expect(int.group).toBe("0|interior|P1");
  });

  it("draws a gable over the top floor at the read slope", () => {
    const m = buildModel(house([plan("Main")]));
    const roof = m.parts.find((p) => p.kind === "roof");
    if (roof?.kind !== "roof") throw new Error("no roof");
    expect(roof.form).toBe("gable");
    // 10 m + 0.3 m overhang each side, half of it at 6:12
    expect(roofHeight(roof)).toBeCloseTo((10.6 / 2) * 0.5);
    expect(roofTriangles(roof).length).toBe(8 * 9);
  });

  it("reads the roof form from the slope text", () => {
    expect(roofForm("4:12 (page 5), gable ASSUMED")).toBe("gable");
    expect(roofForm("5:12 hip")).toBe("hip");
    expect(roofForm("2:12 shed roof")).toBe("shed");
    expect(roofForm(undefined)).toBe("gable");
  });

  it("draws the roof flat when no slope was read", () => {
    const m = buildModel(house([plan("Main")], "flat", 0));
    const roof = m.parts.find((p) => p.kind === "roof");
    expect(roof?.kind === "roof" && roof.form).toBe("flat");
    expect(m.notes.join(" ")).toMatch(/flat/);
  });

  it("puts a second plan of the same storey beside the first", () => {
    const m = buildModel(house([plan("Main"), plan("Main")]));
    const slabs = m.parts.filter((p) => p.kind === "slab");
    if (slabs[1]?.kind !== "slab") throw new Error("no slab");
    expect(Math.min(...slabs[1].poly.map((q) => q[0]))).toBeCloseTo(7);
  });

  it("gives no walls to a storey inside the roof", () => {
    const m = buildModel(house([plan("Main"), plan("Second", 0)]));
    expect(m.parts.some((p) => p.kind === "wall" && p.storey === "Second")).toBe(false);
    expect(m.notes.join(" ")).toMatch(/inside the roof/);
  });

  it("builds nothing without plans", () => {
    expect(buildModel(report()).parts).toHaveLength(0);
  });
});
