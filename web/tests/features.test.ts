import { describe, expect, it } from "vitest";
import { checkTargets, byRelevance, resultText, TARGETS } from "@/lib/targets";
import { dwellings, unitsFromName } from "@/lib/dwellings";
import { colName, crc32, xlsx } from "@/lib/xlsx";
import { workbookSheets, workbook } from "@/lib/workbook";
import { side } from "@/components/Compare";
import { report } from "./fixture";


// read the stored zip back: name -> text
function unzip(b: Uint8Array): Record<string, string> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Record<string, string> = {};
  let p = 0;
  while (v.getUint32(p, true) === 0x04034b50) {
    const size = v.getUint32(p + 18, true);
    const n = v.getUint16(p + 26, true);
    const name = new TextDecoder().decode(b.subarray(p + 30, p + 30 + n));
    const data = b.subarray(p + 30 + n, p + 30 + n + size);
    expect(crc32(data)).toBe(v.getUint32(p + 14, true));
    out[name] = new TextDecoder().decode(data);
    p += 30 + n + size;
  }
  return out;
}

describe("city limits", () => {
  it("every limit names its document, section and date", () => {
    for (const t of TARGETS) {
      expect(t.source.url).toMatch(/^https:\/\//);
      expect(t.source.section).not.toBe("");
      expect(t.source.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("checks A1-A3 and whole life per m²", () => {
    const r = checkTargets(11_000, 16_000, 100); // 110 and 160 kg/m²
    const van = r.find((x) => x.target.id === "vancouver-upfront")!;
    expect(van.meets).toBe(true);
    expect(van.margin).toBe(10);
    expect(van.belowBenchmark).toBeCloseTo(45);
    expect(resultText(van)).toBe("Meets, 10 under");
    const whole = r.find((x) => x.target.id === "vancouver-whole-life")!;
    expect(whole.meets).toBe(false);
    expect(resultText(whole)).toBe("Over by 10");
    expect(r.find((x) => x.target.id === "toronto-tier2")!.meets).toBe(true);
  });

  it("says what is missing instead of guessing", () => {
    const r = checkTargets(11_000, null, 100);
    expect(resultText(r.find((x) => x.target.scope === "A1-C4")!)).toBe("Needs life cycle stages");
    expect(checkTargets(11_000, 1, 0).every((x) => x.meets == null)).toBe(true);
  });

  it("puts the jurisdiction's limits first", () => {
    const { local, other } = byRelevance(checkTargets(1, 1, 1), "Ontario");
    expect(local.map((x) => x.target.place)).toEqual(["Toronto"]);
    expect(other).toHaveLength(2);
  });
});

describe("dwellings", () => {
  it("reads plex words from the set name", () => {
    expect(unitsFromName("AB_Fourplex01_Drawings")).toBe(4);
    expect(unitsFromName("ON_Sixplex")).toBe(6);
    expect(unitsFromName("ADU01")).toBeNull();
    expect(dwellings("", "Rowhouse02")).toEqual({ n: 1, from: "default" });
    expect(dwellings("3", "ON_Sixplex")).toEqual({ n: 3, from: "entered" });
    expect(dwellings("", "ON_Sixplex")).toEqual({ n: 6, from: "name" });
    // what the drawings state beats the file name; what the reader types beats both
    expect(dwellings("", "AB_Rowhouse_01", { n: 4, page: 2 })).toEqual({ n: 4, from: "drawings", page: 2 });
    expect(dwellings("3", "AB_Rowhouse_01", { n: 4, page: 2 })).toEqual({ n: 3, from: "entered" });
  });
});

describe("xlsx", () => {
  it("names columns past Z", () => {
    expect(colName(0)).toBe("A");
    expect(colName(25)).toBe("Z");
    expect(colName(26)).toBe("AA");
    expect(colName(701)).toBe("ZZ");
  });

  it("writes a zip with the workbook parts and escaped text", () => {
    const files = unzip(xlsx([{ name: "A/B: test", rows: [["a < b & c", 1.5, { v: 2, s: "int" }]] }]));
    expect(Object.keys(files)).toEqual([
      "[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml",
    ]);
    expect(files["xl/workbook.xml"]).toContain('name="A B  test"');
    expect(files["xl/worksheets/sheet1.xml"]).toContain("a &lt; b &amp; c");
    expect(files["xl/worksheets/sheet1.xml"]).toContain('<c r="B1" s="3"><v>1.5</v></c>');
    expect(files["xl/worksheets/sheet1.xml"]).toContain('<c r="C1" s="2"><v>2</v></c>');
  });
});

describe("workbook", () => {
  it("has the summary, contribution, materials, alternatives and assumptions", () => {
    const r = report();
    const sheets = workbookSheets({ report: r, qty: r.boq.map((x) => x.qty), active: {}, facts: { jurisdiction: "Ontario", area: "", pile: 6 }, date: "2026-11-14" });
    expect(sheets.map((s) => s.name)).toEqual(["Summary", "Contribution", "Materials", "Alternatives", "Assumptions"]);
    const flat = (i: number) => JSON.stringify(sheets[i].rows);
    expect(flat(0)).toContain("Toronto Green Standard v4, Tier 2");
    expect(flat(0)).toContain("GHG 3.1");
    expect(flat(1)).toContain("Foundations");
    expect(sheets[2].rows).toHaveLength(r.boq.length + 1);
    expect(flat(3)).toContain("XPS → EPS");
    expect(unzip(workbook({ report: r, qty: r.boq.map((x) => x.qty), active: {}, facts: { jurisdiction: "", area: "", pile: 6 } }))["xl/worksheets/sheet3.xml"]).toContain("screw pile");
  });

  it("follows edits and swaps like the screen", () => {
    const r = report();
    const total = (active: Record<string, string>) => {
      const s = workbookSheets({ report: r, qty: r.boq.map((x) => x.qty), active, facts: { jurisdiction: "", area: "", pile: 6 } });
      return (s[0].rows.find((row) => row[0] === "Embodied carbon, A1–A3")![1] as { v: number }).v;
    };
    expect(total({})).toBe(1600);
    expect(total({ xps: "xps_eps" })).toBe(1450);
  });
});

describe("compare", () => {
  it("sums each side by element and reads targets", () => {
    const a = side(report());
    expect(a.total).toBeCloseTo(1600);
    expect(a.byElement.get("foundations")).toBeCloseTo(1000);
    expect(a.targets).toHaveLength(TARGETS.length);
    expect(a.name).toBe("Test House");
  });
});
