import { describe, expect, it } from "vitest";
import { tidyWalls } from "@/lib/tidywalls";
import type { Pt } from "@/lib/model3d";

// a 10 x 6 m box, outside face on the outline
const box: Pt[] = [[0, 0], [10, 0], [10, 6], [0, 6]];

describe("tidyWalls", () => {
  it("runs a wall that stops short of the outside wall into it", () => {
    const { walls } = tidyWalls([{ id: "a", a: [4, 0.4], b: [4, 5.6], t: 0.12 }], box, 0.2);
    expect(walls).toHaveLength(1);
    expect(walls[0].a[1]).toBeCloseTo(0.1);
    expect(walls[0].b[1]).toBeCloseTo(5.9);
  });

  it("joins pieces in line and keeps a door-sized break as a doorway", () => {
    const { walls } = tidyWalls(
      [
        { id: "a", a: [0.4, 3], b: [4, 3], t: 0.12 },
        { id: "b", a: [4.9, 3], b: [9.6, 3], t: 0.12 },
      ],
      box,
      0.2,
    );
    expect(walls).toHaveLength(1);
    expect(walls[0].ids).toEqual(["a", "b"]);
    expect(walls[0].doors).toHaveLength(1);
    expect(walls[0].doors[0].u1 - walls[0].doors[0].u0).toBeCloseTo(0.9);
  });

  it("closes a T junction and a corner between interior walls", () => {
    const { walls } = tidyWalls(
      [
        { id: "h", a: [0.4, 3], b: [6, 3], t: 0.12 }, // runs into the outside wall on the left
        { id: "v", a: [3, 3.3], b: [3, 5.6], t: 0.12 }, // stops 0.3 m short of h
        { id: "c", a: [6.3, 3.0], b: [6.3, 1.5], t: 0.12 }, // corner with h's free end
      ],
      box,
      0.2,
    );
    const v = walls.find((w) => w.id === "v")!;
    expect(Math.min(v.a[1], v.b[1])).toBeCloseTo(3);
    const h = walls.find((w) => w.id === "h")!;
    expect(Math.max(h.a[0], h.b[0])).toBeCloseTo(6.3);
  });

  it("drops short loose pieces and folds stacked ones", () => {
    const { walls, dropped } = tidyWalls(
      [
        { id: "loose", a: [5, 2], b: [5.6, 2], t: 0.12 },
        { id: "long", a: [2, 0.4], b: [2, 5.6], t: 0.2 },
        { id: "stack", a: [2.05, 1], b: [2.05, 3], t: 0.15 },
      ],
      box,
      0.2,
    );
    expect(dropped).toBe(1);
    expect(walls).toHaveLength(1);
    expect(walls[0].ids).toEqual(["long", "stack"]);
  });
});
