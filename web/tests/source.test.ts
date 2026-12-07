import { describe, expect, it } from "vitest";
import { pageImage, pagesNamed, pdfAt } from "@/lib/source";

describe("source links", () => {
  it("opens the kept PDF at the page a number came from", () => {
    const r = { drawing: "/api/source/project/7" };
    expect(pdfAt(r, 12)).toBe("/api/source/project/7/pdf#page=12");
    expect(pdfAt(r)).toBe("/api/source/project/7/pdf");
    expect(pageImage(r, 12)).toBe("/api/source/project/7/page/12");
  });

  it("gives no link when the drawing set was not kept", () => {
    expect(pdfAt({}, 12)).toBeNull();
    expect(pageImage({}, 12)).toBeNull();
  });

  it("finds the pages a pile type's sizes were read from", () => {
    expect(pagesNamed({ od_mm: "page 12", length_m: "assumed", helices: "page 12", helix_mm: "page 3", wall_mm: "drawings" })).toEqual([3, 12]);
    expect(pagesNamed({ length_m: "assumed" })).toEqual([]);
  });
});
