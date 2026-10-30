import { describe, expect, it } from "vitest";
import { why } from "@/components/MaterialsTable";
import { elementOf } from "@/lib/elements";
import { floorOf, floorStops, sourcesOf } from "@/lib/floors";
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

describe("floors and sources", () => {
  it("guesses a floor when the engine sends none", () => {
    const r = make();
    expect(floorOf(r, 0)).toBe("Foundation");
    r.boq[0].floor = "Main";
    expect(floorOf(r, 0)).toBe("Main");
  });

  it("orders slider stops bottom to top with shared rows last", () => {
    const r = make();
    r.boq.forEach((row, i) => (row.floor = ["Roof", "Whole building", "Main", "Foundation"][i % 4]));
    expect(floorStops(r)).toEqual(["Foundation", "Main", "Roof", "Whole building"].filter((f) => r.boq.some((x) => x.floor === f)));
  });

  it("maps cited sheets to their PDF pages", () => {
    const r = make();
    r.sheets = [{ sheet_no: "S201", title: "Foundation plan", page: 7 }];
    r.boq[0].sheets = "S201";
    r.boq[0].pages = [7, 9];
    expect(sourcesOf(r, 0)).toEqual([
      { sheet: "S201", title: "Foundation plan", page: 7 },
      { sheet: "", title: "", page: 9 },
    ]);
  });
});

describe("why a row is assumed", () => {
  it("uses the engine's note, else says it is not on the drawings", () => {
    expect(why({ note: "Pile length NOT ON DRAWINGS: 6 m used" })).toBe("Pile length not on drawings: 6 m used");
    expect(why({ source: "NOT ON DRAWINGS, assumed value, page 7" })).toBe("not on the drawings");
    expect(why({})).toBe("not on the drawings");
    expect(why({ note: "NOT ON DRAWINGS: typical foundation assumed" })).toBe("Not on drawings: typical foundation assumed");
  });
});
