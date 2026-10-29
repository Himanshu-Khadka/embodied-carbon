import { describe, expect, it } from "vitest";
import { elementOf } from "@/lib/elements";
import { matches, sameFocus } from "@/lib/focus";
import { report as make } from "./fixture";

const report = make();

describe("building elements", () => {
  it("groups engine parts the way the CMHC reports do", () => {
    expect(elementOf("Concrete").id).toBe("foundations");
    expect(elementOf("Screw piles").id).toBe("foundations");
    expect(elementOf("Exterior walls").id).toBe("walls");
    expect(elementOf("Interior walls").id).toBe("interiors");
    expect(elementOf("Something new").id).toBe("other");
  });

  it("filters rows by element, family or row", () => {
    expect(matches(report, 0, { element: "foundations" })).toBe(true);
    expect(matches(report, 1, { element: "foundations" })).toBe(false);
    expect(matches(report, 0, { element: "foundations", family: "wood" })).toBe(false);
    expect(matches(report, 2, { row: 2 })).toBe(true);
    expect(matches(report, 1, null)).toBe(true);
    expect(sameFocus({ element: "roof" }, { element: "roof" })).toBe(true);
    expect(sameFocus({ element: "roof" }, null)).toBe(false);
  });
});
