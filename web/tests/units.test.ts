import { describe, expect, it } from "vitest";
import type { BoqRow } from "@/lib/types";
import { fromShown, shownUnit, swapPerUnit, toShown } from "@/lib/units";

const row = (r: Partial<BoqRow>): BoqRow => ({ category: "", assembly: "", item: "", qty: 1, unit: "m3", material: "", kgco2e: 1, status: "measured", ...r });

describe("units", () => {
  it("shows boards as area at their thickness", () => {
    const gyp = row({ qty: 1.755, source: "135 m2 x 13 mm; measured off the drawings, page 3" });
    expect(shownUnit(gyp).unit).toBe("m²");
    expect(toShown(gyp, 1.755)).toBeCloseTo(135);
    expect(fromShown(gyp, 100)).toBeCloseTo(1.3);
  });

  it("shows batts and studs per m² of wall", () => {
    const batt = row({ qty: 14.6, source: "135 m2 x 140 mm, less the studs; NOT ON DRAWINGS" });
    expect(toShown(batt, 14.6)).toBeCloseTo(135);
    const studs = row({ qty: 4.3, source: "timber only: studs and plates in 135 m2 of 140 mm framing" });
    expect(shownUnit(studs).unit).toBe("m²");
  });

  it("shows rails as the wall area they cover", () => {
    const z = row({ unit: "kg", qty: 280.4, source: "135 m2, rails @ 400 mm x 0.83 kg/m; NOT ON DRAWINGS" });
    expect(toShown(z, 280.4)).toBeCloseTo(135.1, 0);
  });

  it("leaves concrete, pipes and plain areas alone", () => {
    expect(shownUnit(row({ source: "worked out from drawn sizes" })).unit).toBe("m³");
    expect(shownUnit(row({ unit: "m" })).unit).toBe("m");
    expect(shownUnit(row({ unit: "m2" })).unit).toBe("m²");
  });

  it("gives a swap per unit of its biggest row", () => {
    const rows = [row({ qty: 7.6, kgco2e: 900, source: "100 m2 x 76 mm; measured" })];
    const u = swapPerUnit(rows, { id: "a", group: "a", label: "", note: "", factor: "", saved_kg: 0, saved_pct: 0, rows: [[0, 300]] });
    expect(u).toEqual({ before: 9, after: 3, unit: "m²" });
  });
});
