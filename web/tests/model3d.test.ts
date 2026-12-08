import { describe, expect, it } from "vitest";
import { buildModel, edgeDistance, flights, gableTriangles, grow, metresPerPx, overlap, partIs, partRows, placeOn, type Pt, roofForm, roofTriangles, type Run } from "@/lib/model3d";
import type { Plan, Report } from "@/lib/types";
import { report } from "./fixture";

// 100 px square drawn clockwise on screen, 40 m round: 0.1 m per px, 10 m x 10 m
function plan(storey: string, height = 2.7, size = 100, at?: [number, number]): Plan {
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
    // image px = page pt here (zoom 1); 0.1 m per pt
    ...(at ? { origin_pt: at, zoom: 1 } : {}),
    walls: [
      { id: `${storey}-0`, kind: "exterior", type: "W1", line: [0, 0, size, 0], length_m: 10 },
      { id: `${storey}-1`, kind: "interior", type: "P1", line: [50, 0, 50, 50], length_m: 5, thickness_mm: 140 },
    ],
  };
}

function house(plans: Plan[], slope = "6:12", rise = 6): Report {
  return { ...report(), plans, roof: { rise_per_12: rise, slope, overhang_m: 0.3 } };
}

const square = (x0: number, z0: number, s: number): Pt[] => [
  [x0, z0],
  [x0 + s, z0],
  [x0 + s, z0 + s],
  [x0, z0 + s],
];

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
    // eaves drop below the wall top by the overhang at the slope: 5.5 - 0.3 x 6/12
    expect(roof.y0).toBeCloseTo(5.35);
    expect(m.parts.filter((p) => p.kind === "slab")).toHaveLength(2);
  });

  it("keeps walls in metres; outside walls thicken inwards", () => {
    const m = buildModel(house([plan("Main")]));
    const ext = m.parts.find((p) => p.kind === "wall" && p.exterior);
    if (ext?.kind !== "wall") throw new Error("no wall");
    expect(ext.a).toEqual([-5, -5]);
    expect(ext.b).toEqual([5, -5]);
    expect(ext.inward[1]).toBeGreaterThan(0);
    expect(ext.element).toBe("walls");
    const int = m.parts.find((p) => p.kind === "wall" && !p.exterior);
    if (int?.kind !== "wall") throw new Error("no wall");
    expect(int.t).toBeCloseTo(0.14);
    expect(int.group).toBe("0|interior|P1");
    expect(int.element).toBe("interiors");
  });

  it("stacks an upper floor where the sheet puts it", () => {
    // second floor is 6 m wide, drawn 2 m in from the main floor's left side on its sheet
    const main = plan("Main", 3, 100, [100, 100]);
    const second = plan("Second", 2.5, 60, [120, 100]);
    const m = buildModel(house([main, second]));
    const s0 = m.parts.find((p) => p.kind === "slab" && p.storey === "Main");
    const s1 = m.parts.find((p) => p.kind === "slab" && p.storey === "Second");
    if (s0?.kind !== "slab" || s1?.kind !== "slab") throw new Error("no slabs");
    expect(s1.poly[0][0] - s0.poly[0][0]).toBeCloseTo(2);
    expect(s1.poly[0][1] - s0.poly[0][1]).toBeCloseTo(0);
    expect(m.notes.join(" ")).not.toMatch(/elsewhere on its sheet/);
  });

  it("finds the best fit when the sheet places the floor off the one below", () => {
    const lower = square(0, 0, 10);
    const upper = square(0, 0, 6);
    // the sheet would put it 30 m away: fit by a shared corner instead
    const fit = placeOn(upper, lower, [30, 0]);
    expect(fit.how).toBe("fit");
    expect(overlap(upper.map(([x, z]) => [x + fit.offset[0], z + fit.offset[1]] as Pt), lower)).toBeCloseTo(1);
  });

  it("measures overlap and distance to the outline", () => {
    expect(overlap(square(5, 0, 10), square(0, 0, 10))).toBeCloseTo(0.5, 1);
    expect(edgeDistance([5, 5], square(0, 0, 10))).toBeCloseTo(5);
    expect(grow(square(0, 0, 10), 0.5)[0][0]).toBeCloseTo(-0.5);
  });

  it("roofs the top floor's own outline plus the overhang", () => {
    const m = buildModel(house([plan("Main")], "6:12 hip"));
    const roof = m.parts.find((p) => p.kind === "roof");
    if (roof?.kind !== "roof") throw new Error("no roof");
    expect(roof.form).toBe("hip");
    expect(Math.min(...roof.poly.map((q) => q[0]))).toBeCloseTo(-5.3);
    // hip peak above the wall top: half of 10.6 m at 6:12, less the eave drop
    expect(roof.peak).toBeCloseTo(2.5, 1);
  });

  it("follows an L-shaped top floor with a hipped roof", () => {
    const L: Pt[] = [
      [0, 0],
      [10, 0],
      [10, 4],
      [4, 4],
      [4, 10],
      [0, 10],
    ];
    const tris = roofTriangles(L, 0, 12, "hip");
    const ys = tris.filter((_, i) => i % 3 === 1);
    expect(Math.max(...ys)).toBeCloseTo(2, 1); // 4 m wide wings at 12:12
    // nothing over the missing corner of the L
    for (let i = 0; i < tris.length; i += 3) expect(tris[i] > 4.01 && tris[i + 2] > 4.01).toBe(false);
  });

  it("draws a gable on a rectangle when the drawings say gable", () => {
    const m = buildModel(house([plan("Main")], "4:12 (page 5), gable ASSUMED", 4));
    const roof = m.parts.find((p) => p.kind === "roof");
    expect(roof?.kind === "roof" && roof.form).toBe("gable");
  });

  it("reads the roof form from the slope text", () => {
    expect(roofForm("4:12 (page 5), gable ASSUMED")).toBe("gable");
    expect(roofForm("5:12 hip")).toBe("hip");
    expect(roofForm("2:12 shed roof")).toBe("shed");
    expect(roofForm("6:12")).toBeUndefined();
  });

  it("draws the roof flat when no slope was read", () => {
    const m = buildModel(house([plan("Main")], "flat", 0));
    const roof = m.parts.find((p) => p.kind === "roof");
    expect(roof?.kind === "roof" && roof.form).toBe("flat");
    expect(m.notes.join(" ")).toMatch(/flat/);
  });

  it("gives each part the element and floor its carbon rows use", () => {
    const r = house([plan("Main"), plan("Second")]);
    r.boq = [
      { category: "Concrete", assembly: "F1", item: "slab", qty: 10, unit: "m3", material: "concrete_25", kgco2e: 1000, status: "measured", floor: "Foundation" },
      { category: "Upper floors", assembly: "F2", item: "joists", qty: 10, unit: "m", material: "i_joist", kgco2e: 300, status: "measured", floor: "Second" },
      { category: "Roof", assembly: "R1", item: "truss", qty: 10, unit: "m", material: "lumber", kgco2e: 200, status: "measured", floor: "Roof" },
    ];
    const m = buildModel(r);
    const ground = m.parts.find((p) => p.id === "slab-0")!;
    const upper = m.parts.find((p) => p.id === "slab-1")!;
    const roof = m.parts.find((p) => p.kind === "roof")!;
    expect(partRows(r, ground)).toEqual([0]);
    expect(partRows(r, upper)).toEqual([1]);
    expect(partRows(r, roof)).toEqual([2]);
    expect(partIs(m.parts.find((p) => p.kind === "wall" && p.exterior)!, "openings", false)).toBe(true);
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

describe("roof heights", () => {
  it("keeps the wings of a U at their own ridge height", () => {
    const U: Pt[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [6, 10],
      [6, 4],
      [4, 4],
      [4, 10],
      [0, 10],
    ];
    expect(edgeDistance([2, 5], U)).toBeCloseTo(2);
    expect(edgeDistance([2, 4], U)).toBeCloseTo(2);
    expect(edgeDistance([5, 2], U)).toBeCloseTo(2);
  });
});

describe("windows and doors", () => {
  it("cuts each opening the plan shows into the outside wall it sits in", () => {
    const main = plan("Main", 2.7);
    main.openings = [
      { kind: "window", line: [20, 0, 32, 0], height_m: 1.219, sill_m: 0.881, height_read: true },
      { kind: "door", line: [60, 0, 69, 0], height_m: 2.03, sill_m: 0, height_read: false },
    ];
    const m = buildModel(house([main]));
    const wall = m.parts.find((p) => p.kind === "wall" && p.exterior);
    if (wall?.kind !== "wall") throw new Error("no wall");
    expect(wall.holes).toHaveLength(2);
    expect(wall.holes[0].u0).toBeCloseTo(2);
    expect(wall.holes[0].u1).toBeCloseTo(3.2);
    expect(wall.holes[0].v0).toBeCloseTo(0.881);
    expect(wall.holes[1].v0).toBe(0);
    const ops = m.parts.filter((p) => p.kind === "opening");
    expect(ops.map((p) => p.kind === "opening" && p.type)).toEqual(["window", "door"]);
    expect(ops.every((p) => p.element === "openings" && p.floor === "Main")).toBe(true);
    expect(partIs(ops[0], "openings")).toBe(true);
    expect(m.notes.join(" ")).toMatch(/2 windows and doors placed/);
  });

  it("says so when a result has no window positions", () => {
    const m = buildModel(house([plan("Main")]));
    expect(m.notes.join(" ")).toMatch(/no window positions/);
  });
});

describe("gable roof", () => {
  it("closes the gable ends with wall up to the ridge", () => {
    const m = buildModel(house([plan("Main")], "4:12 gable", 4));
    const g = m.parts.find((p) => p.kind === "gable");
    if (g?.kind !== "gable") throw new Error("no gable");
    // 10 m wide, 5 m run at 4:12 = 1.667 m high: 2 x half x 10 x 1.667
    expect(g.area).toBeCloseTo(16.67, 1);
    expect(g.element).toBe("walls");
  });
});

describe("shed roof and ridge direction", () => {
  const rect = { x0: 0, x1: 10, z0: 0, z1: 4 };
  it("runs the walls up to a shed roof: two sloping sides and the tall wall", () => {
    const g = gableTriangles(rect, 2.7, 3 / 12, "shed");
    // 4 m run at 3:12 = 1 m: two side triangles (2 x half x 4 x 1) + the 10 m high wall x 1 m
    expect(g.area).toBeCloseTo(14, 5);
    const ys = g.tris.filter((_, i) => i % 3 === 1);
    expect(Math.max(...ys)).toBeCloseTo(3.7, 5);
  });
  it("turns the gable when its end is as wide as the long side", () => {
    const along = gableTriangles(rect, 2.7, 6 / 12);
    const across = gableTriangles(rect, 2.7, 6 / 12, "gable", true);
    expect(along.area).toBeCloseTo(4 * 1, 5); // ends 4 m wide, 1 m high
    expect(across.area).toBeCloseTo(10 * 2.5, 5); // ends 10 m wide, 2.5 m high
  });
});


describe("what a part says when pointed at", async () => {
  const { describe: tell } = await import("@/components/Model3D");
  const interior = { category: "Interior walls", assembly: "P1", item: "partition", qty: 9, unit: "m", material: "softwood_lumber", kgco2e: 90, status: "measured" as const, floor: "Main" };
  const outside = { ...interior, category: "Exterior walls", assembly: "W1", item: "wall", kgco2e: 400 };

  it("gives a wall read off the drawing its own length and its share of the carbon", () => {
    // two partitions as drawn, 5 m and 4 m; the takeoff's measured piece is replaced by them
    const p = { ...plan("Main"), model_walls: [[50, 0, 52, 50, 140], [0, 60, 40, 62, 140]] as Plan["model_walls"] };
    const R = { ...house([p]), boq: [interior] };
    const parts = buildModel(R).parts;
    const drawn = parts.filter((x) => x.kind === "wall" && !x.exterior);
    expect(drawn.length).toBe(2);
    const told = drawn.map((x) => tell(R, [90], {}, x, parts));
    expect(told.map((t) => t.kg).reduce((a, b) => a + b, 0)).toBeCloseTo(90); // the group's carbon, shared by length
    for (const t of told) {
      expect(t.kg).toBeGreaterThan(0);
      expect(t.m2).toBeGreaterThan(0);
      expect(t.line).not.toMatch(/^0\.00 m/);
    }
  });

  it("gives an outline side the takeoff did not list a length and a share too", () => {
    const R = { ...house([plan("Main")]), boq: [outside] };
    const parts = buildModel(R).parts;
    const sides = parts.filter((x) => x.kind === "wall" && x.exterior);
    expect(sides.length).toBe(4); // one measured, three filled in from the outline
    const told = sides.map((x) => tell(R, [400], {}, x, parts));
    expect(told.every((t) => t.kg > 0 && t.m2 > 0)).toBe(true);
    expect(told.map((t) => t.kg).reduce((a, b) => a + b, 0)).toBeCloseTo(400);
  });
});

describe("what a window says when pointed at", async () => {
  const { describe: tell } = await import("@/components/Model3D");

  it("shares the building's windows-and-doors carbon when the rows name no floor", () => {
    const main = plan("Main", 2.7);
    main.openings = [
      { kind: "window", line: [20, 0, 32, 0], height_m: 1.2, sill_m: 0.9, height_read: true },
      { kind: "door", line: [60, 0, 69, 0], height_m: 2.0, sill_m: 0, height_read: false },
    ];
    // one row for every window and door in the house, on no floor in particular
    const row = { category: "Windows and doors", assembly: "", item: "windows and doors", qty: 2, unit: "ea", material: "pvc_window", kgco2e: 300, status: "measured" as const };
    const R = { ...house([main]), boq: [row] };
    const parts = buildModel(R).parts;
    const told = parts.filter((x) => x.kind === "opening").map((x) => tell(R, [300], {}, x, parts));
    expect(told).toHaveLength(2);
    expect(told.every((t) => t.kg > 0)).toBe(true);
    expect(told.map((t) => t.kg).reduce((a, b) => a + b, 0)).toBeCloseTo(300);
  });
});

describe("windows when only some floors list their own", async () => {
  const { describe: tell } = await import("@/components/Model3D");

  it("counts every window row once: a floor's own rows on that floor, the rest shared by the others", () => {
    const opening = { kind: "window" as const, line: [20, 0, 32, 0] as [number, number, number, number], height_m: 1.2, sill_m: 0.9, height_read: true };
    const main = { ...plan("Main", 2.7), openings: [opening] };
    const second = { ...plan("Second", 2.7), openings: [opening] };
    const row = { category: "Windows and doors", assembly: "", item: "windows", qty: 1, unit: "ea", material: "pvc_window", status: "measured" as const };
    // 100 kg listed on the main floor, 60 kg for the house on no floor
    const R = { ...house([main, second]), boq: [{ ...row, kgco2e: 100, floor: "Main" }, { ...row, kgco2e: 60 }] };
    const parts = buildModel(R).parts;
    const told = parts.filter((x) => x.kind === "opening").map((x) => ({ floor: x.floor, kg: tell(R, [100, 60], {}, x, parts).kg }));
    expect(told.find((t) => t.floor === "Main")?.kg).toBeCloseTo(100);
    expect(told.find((t) => t.floor === "Second")?.kg).toBeCloseTo(60);
  });
});

describe("outlines as the engine sends them", () => {
  it("roofs a closed outline (first corner repeated) the same as an open one", () => {
    const open = plan("Main");
    const closed = { ...open, outline: [...open.outline, open.outline[0]] };
    const roofOf = (p: Plan) => buildModel(house([p])).parts.find((x) => x.kind === "roof");
    expect(roofOf(closed)).toEqual(roofOf(open));
  });

  it("gives a finite size when no plan has a measured outline", () => {
    const m = buildModel(house([{ ...plan("Main"), outline: [] }]));
    expect(m.parts).toEqual([]);
    expect(m.size.every(Number.isFinite)).toBe(true);
  });
});

describe("stairs between two floors", () => {
  const run = (a: Pt, b: Pt, n: number, known = false): Run => ({ a, b, w: 0.9, n, going: 0.26, known, lower: false, upper: false });

  it("joins the foot the lower plan shows with the whole run the upper plan shows", () => {
    // no labels: the lower plan's five lines lie at the south end, so that end is the foot
    const lower = [{ ...run([0, 3.12], [0, 2.08], 5), lower: true }];
    const upper = [{ ...run([0, 0], [0, 3.12], 13), upper: true }];
    const { flights: f, used, lost } = flights(lower, upper, 2.8, 14);
    expect(f).toHaveLength(1);
    expect(lost).toBe(0);
    expect([...used]).toEqual([0]);
    expect(f[0].steps).toHaveLength(12);
    expect(f[0].steps[0].a).toEqual([0, 3.12]); // the foot
    expect(f[0].steps[0].y).toBeCloseTo(2.8 / 13); // 13 lines: 13 risers floor to floor
    expect(f[0].steps[11].y).toBeCloseTo((12 * 2.8) / 13);
  });

  it("chains runs that turn into each other and counts the winders' risers at the turn", () => {
    // lower plan: three lines going west from an UP label; upper plan: six lines going south, no label
    const lower = [{ ...run([2, 0], [1.48, 0], 3, true), lower: true }];
    const upper = [{ ...run([0.6, 2.2], [0.6, 0.9], 6), upper: true }];
    const { flights: f, lost } = flights(lower, upper, 2.8, 14);
    expect(lost).toBe(0);
    expect(f).toHaveLength(1);
    expect(f[0].risers).toBe(14);
    const ys = f[0].steps.map((s) => Math.round(s.y / 0.2));
    // 3 + 6 lines of 14 risers: the other five are at the turn
    expect(ys).toEqual([1, 2, 9, 10, 11, 12, 13]);
    expect(f[0].steps[2].a).toEqual([0.6, 0.9]); // the upper run starts at the end next to the lower run's head
  });

  it("does not draw a run it cannot place", () => {
    const { flights: f, lost } = flights([], [{ ...run([0, 0], [0, 1], 4), upper: true }], 2.8, null);
    expect(f).toHaveLength(0);
    expect(lost).toBe(1);
  });

  it("puts the stairs, interior doors and read foundation in the model", () => {
    const main: Plan = {
      ...plan("Main", 2.8),
      stairs: [{ line: [20, 31.2, 20, 0], width_m: 0.9, treads: 13, going_m: 0.26, direction: "up", risers: 14 }],
      doors: [{ line: [50, 20, 50, 28] }],
    };
    const r = house([main, plan("Second", 2.5)]);
    r.boq = [
      { category: "Concrete", assembly: "S201", item: "Grade beam", qty: 12, unit: "m3", material: "concrete", kgco2e: 4000, status: "measured", note: "12.0 m2 x 1000 mm", floor: "Foundation" },
      { category: "Concrete", assembly: "S201", item: "Slab on grade", qty: 13, unit: "m3", material: "concrete", kgco2e: 3000, status: "measured", note: "100.0 m2 x 130 mm", floor: "Foundation" },
    ];
    const m = buildModel(r);
    const stair = m.parts.find((p) => p.kind === "stair");
    expect(stair?.kind === "stair" && stair.steps.length).toBe(12);
    expect(stair?.rows).toEqual([]); // drawn only
    const door = m.parts.find((p) => p.kind === "opening" && p.interior);
    const host = m.parts.find((p) => p.kind === "wall" && door?.kind === "opening" && p.id === door.wall);
    expect(host?.kind === "wall" && host.holes).toEqual([{ u0: 2, u1: expect.closeTo(2.8), v0: 0, v1: 2.03 }]);
    const beam = m.parts.find((p) => p.id === "beam-0");
    expect(beam?.kind === "slab" && [beam.y0, beam.t, beam.rows]).toEqual([-1, expect.closeTo(0.87), [0]]);
    const slab = m.parts.find((p) => p.id === "slab-0");
    expect(slab?.kind === "slab" && [slab.t, slab.rows]).toEqual([0.13, [1]]);
    expect(partRows(r, beam!)).toEqual([0]);
  });
});

describe("carbon colours and the parts drawn without carbon", async () => {
  const { describe: tell, shareClass } = await import("@/components/Model3D");

  it("puts a part's share of the carbon in one of six classes, pale to red", () => {
    expect([0, 0.4, 0.5, 1.9, 4, 9.9, 10, 60].map(shareClass)).toEqual([0, 0, 1, 2, 3, 4, 5, 5]);
  });

  it("gives piles their own rows, and stairs and interior doors none", () => {
    const main: Plan = {
      ...plan("Main", 2.8),
      stairs: [{ line: [20, 31.2, 20, 0], width_m: 0.9, treads: 13, going_m: 0.26, direction: "up", risers: 14 }],
      doors: [{ line: [50, 20, 50, 28] }],
    };
    const pile = { id: "P1", label: "", count: 4, load_kN: null, od_mm: 219, wall_mm: 6.7, length_m: 6, helices: 1, helix_mm: 356, helix_t_mm: 12.7, kg_each: 200, from: { length_m: "assumed" }, row: 1 };
    const R: Report = {
      ...house([main, plan("Second", 2.5)]),
      piles: [pile],
      boq: [
        { category: "Concrete", assembly: "S201", item: "Slab on grade", qty: 13, unit: "m3", material: "concrete", kgco2e: 3000, status: "measured", floor: "Foundation" },
        { category: "Screw piles", assembly: "S201", item: "pile shafts", qty: 800, unit: "kg", material: "steel", kgco2e: 1600, status: "assumed", floor: "Foundation" },
      ],
    };
    const parts = buildModel(R).parts;
    const told = (kind: string) => tell(R, [3000, 1600], {}, parts.find((x) => x.kind === kind && !(x.kind === "opening" && !x.interior))!, parts);
    expect(told("piles")).toMatchObject({ kg: 1600, line: expect.stringContaining("4 piles, 6.0 m long (length assumed)") });
    // the slab keeps the rest of the foundation: the piles are not counted twice
    expect(tell(R, [3000, 1600], {}, parts.find((x) => x.id === "slab-0")!, parts).kg).toBe(3000);
    expect(told("stair")).toMatchObject({ kg: 0, line: expect.stringContaining("14 risers as written, 200 mm each") });
    expect(told("opening")).toMatchObject({ kg: 0, title: "Interior door, main floor" });
  });
});
