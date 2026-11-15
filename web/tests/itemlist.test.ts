import { describe, expect, it } from "vitest";
import { blankRow, parseList, toEngine } from "@/lib/itemlist";
import { elementIn, elementsFor } from "@/lib/elements";

describe("material list paste", () => {
  it("reads a tab-separated paste with no header", () => {
    const rows = parseList("2x6 SPF joists\t120\tlf\tDeck\n25 MPa concrete\t0.8\tm3\tFootings\n");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ description: "2x6 SPF joists", qty: "120", unit: "lf", group: "Deck" });
  });

  it("finds columns by header and splits '12 m3'", () => {
    const rows = parseList('Item,Quantity,Group,Existing\n"Drywall, 5/8",100 m2,Basement,yes\nGravel,"1,200 kg",Site,');
    expect(rows[0]).toMatchObject({ description: "Drywall, 5/8", qty: "100", unit: "m2", group: "Basement", existing: true });
    expect(rows[1]).toMatchObject({ qty: "1200", unit: "kg", existing: false });
  });

  it("drops empty rows when sending", () => {
    const out = toEngine([blankRow(), { ...blankRow("Deck"), description: "deck boards", qty: "1" }]);
    expect(out).toEqual([{ description: "deck boards", qty: "1", unit: "m3", group: "Deck" }]);
  });
});

describe("groups as elements", () => {
  it("uses the list's own groups, biggest first", () => {
    const r = { kind: "list", boq: [{ category: "Fence", kgco2e: 5 }, { category: "Deck", kgco2e: 50 }] };
    expect(elementsFor(r).map((e) => e.label)).toEqual(["Deck", "Fence"]);
    expect(elementIn(r, "Fence").id).toBe("g1");
  });
  it("keeps building elements for drawing sets", () => {
    expect(elementIn({ boq: [] }, "Roof").id).toBe("roof");
  });
});
