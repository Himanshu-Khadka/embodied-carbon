import { describe, expect, it } from "vitest";
import { findFor, findUrl, pageImage, pagesNamed, pdfAt } from "@/lib/source";

describe("what to box on a page", () => {
  it("looks for the row as drawn, and for its type tag", () => {
    expect(findFor({ item: "LIGHT-WEIGHT CLADDING PLACE HOLDER", assembly: "W2" })).toEqual({ q: "LIGHT-WEIGHT CLADDING PLACE HOLDER", tag: "W2" });
    expect(findFor({ item: "WB01 WINDOW TYPE B CASEMENT x4", assembly: "OPEN" }).tag).toBe("WB01");
  });

  it("asks only when the drawing set is on file", () => {
    expect(findUrl({}, 3, { q: "a", tag: "W2" })).toBeNull();
    expect(findUrl({ drawing: "/api/source/sample/S" }, 3, { q: "a b", tag: "W2" })).toBe("/api/source/sample/S/find/3?q=a+b&tag=W2");
  });
});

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
