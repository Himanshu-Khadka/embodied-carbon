import { describe, expect, it } from "vitest";
import { massKg, pileCsv, sized, withPileEdits } from "@/lib/piles";
import type { PileType, Report } from "@/lib/types";

const P: PileType = {
  id: "P1", label: "Pf 51-100 kN", count: 10, load_kN: 85, row: 0,
  od_mm: 219.1, wall_mm: 8.18, length_m: 6, helices: 1, helix_mm: 356, helix_t_mm: 12.7,
  kg_each: 0, from: { od_mm: "drawings", wall_mm: "drawings", helix_t_mm: "page 12" },
};
P.kg_each = massKg(P);

describe("screw piles", () => {
  it("weighs a pile like the engine does", () => {
    // engine: pi*(od-wall)*wall*L*7850 + pi/4*(h^2-od^2)*t*7850, in metres
    const shaft = Math.PI * (0.2191 - 0.00818) * 0.00818 * 6 * 7850;
    const helix = (Math.PI / 4) * (0.356 ** 2 - 0.2191 ** 2) * 0.0127 * 7850;
    expect(P.kg_each).toBeCloseTo(shaft + helix, 6);
  });

  it("applies all-type changes, then the type's own", () => {
    const t = sized(P, { all: { length_m: 7.5 }, P1: { helices: 2 } });
    expect(t.length_m).toBe(7.5);
    expect(t.helices).toBe(2);
    expect(t.from.length_m).toBe("entered");
    expect(t.from.od_mm).toBe("drawings");
    expect(sized(P, { all: { length_m: 7.5 }, P1: { length_m: 9 } }).length_m).toBe(9);
  });

  it("rescales only the pile rows", () => {
    const r = { boq: [{ qty: 10 * P.kg_each }, { qty: 3 }], piles: [P] } as unknown as Report;
    const q = withPileEdits(r, [10 * P.kg_each, 5], { P1: { length_m: 9 } });
    expect(q[0]).toBeCloseTo(10 * massKg({ ...P, length_m: 9 }), 6);
    expect(q[1]).toBe(5);
  });

  it("lists types in the CSV with where each size came from", () => {
    const csv = pileCsv({ piles: [P] } as unknown as Report, { P1: { helices: 2 } });
    expect(csv).toContain('"P1","Pf 51-100 kN","10","219.1","8.18","6","2"');
    expect(csv).toContain('"drawings","drawings","assumed","entered","assumed","page 12"');
  });
});
