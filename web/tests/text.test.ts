import { describe, expect, it } from "vitest";
import { tidy } from "@/lib/text";

describe("tidy", () => {
  it("puts drawing capitals into sentence case, keeping codes and sizes", () => {
    expect(tidy("NON-COMBUSTIBLE RIGID INSULATION 1 (R-12.0)")).toBe("Non-combustible rigid insulation 1 (R-12.0)");
    expect(tidy("ENGINEERED WOOD JOIST OR I-JOIST")).toBe("Engineered wood joist or I-joist");
    expect(tidy("T&G PLYWOOD SUBFLOOR, SCREWED & GLUED")).toBe("T&G plywood subfloor, screwed & glued");
    expect(tidy("XPS UNDER SLAB 50MM")).toBe("XPS under slab 50MM");
    expect(tidy("VENTED CAVITY W/ METAL Z-GIRTS @ 400mm O/C")).toBe("Vented cavity w/ metal Z-girts @ 400mm O/C");
  });
  it("keeps drawing codes", () => {
    expect(tidy("OPEN WA01 WINDOW TYPE A")).toBe("Open WA01 window type A");
  });
  it("leaves mixed-case names alone", () => {
    expect(tidy("Slab on grade 102 mm")).toBe("Slab on grade 102 mm");
  });
});
