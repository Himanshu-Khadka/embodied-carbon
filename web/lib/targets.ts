// City limits for embodied carbon per m² of floor. Every number has its document,
// section and the date we read it, shown in the report next to the result.

import type { Limit } from "./prefs";

export type Scope = "A1-A3" | "A1-C4";

export interface Target {
  id: string;
  place: string;
  name: string;
  scope: Scope;
  limit: number; // kgCO2e/m², at or under passes
  benchmark?: number; // the typical home the limit is cut from
  area: string; // which floor area the city divides by
  note?: string;
  source: { title: string; section: string; url: string; checked: string };
  regions: string[]; // jurisdictions in Settings this target belongs to
  own?: boolean; // the builder's own limit, from Settings
}

const VANCOUVER = {
  title: "City of Vancouver, Embodied Carbon Assessment Guide for Low-rise Residential Buildings (Part 9), Appendix II, 2025-12-08",
  url: "https://vancouver.ca/files/cov/embodied-carbon-low-rise-residential-part-9-appendix-ii-2025-12-08.pdf",
  checked: "2026-11-14",
};

export const TARGETS: Target[] = [
  {
    id: "vancouver-upfront",
    place: "Vancouver",
    name: "Zero emission homes, upfront",
    scope: "A1-A3",
    limit: 120,
    benchmark: 200,
    area: "Heated floor area (EnerGuide), no garage or unheated crawl space",
    source: { ...VANCOUVER, section: "Section II.2, Table viii" },
    regions: ["British Columbia"],
  },
  {
    id: "vancouver-whole-life",
    place: "Vancouver",
    name: "Zero emission homes, cradle to grave",
    scope: "A1-C4",
    limit: 150,
    benchmark: 250,
    area: "Heated floor area (EnerGuide), no garage or unheated crawl space",
    note: "60-year life. We count A4, A5, B4 and C1–C4 at default rates; B1–B3 and B5 are not counted.",
    source: { ...VANCOUVER, section: "Section II.2, Table viii" },
    regions: ["British Columbia"],
  },
  {
    id: "toronto-tier2",
    place: "Toronto",
    name: "Toronto Green Standard v4, Tier 2",
    scope: "A1-A3",
    limit: 250,
    area: "Heated floor area, no parking",
    source: {
      title: "City of Toronto, Toronto Green Standard v4, Low-rise residential, Building energy and emissions",
      section: "GHG 3.1 Low embodied emissions materials",
      url: "https://www.toronto.ca/city-government/planning-development/official-plan-guidelines/toronto-green-standard/toronto-green-standard-version-4/low-rise-residential-version-4/buildings-energy-emissions/",
      checked: "2026-11-14",
    },
    regions: ["Ontario"],
  },
];

export interface TargetResult {
  target: Target;
  value: number | null; // kgCO2e/m²; null when we can't work it out (no area, no life cycle data)
  margin: number | null; // limit - value; >= 0 meets
  meets: boolean | null;
  belowBenchmark: number | null; // % under the benchmark, negative = over it
}

const ownTarget = (l: Limit, i: number): Target => ({
  id: `own-${i}`,
  place: l.place,
  name: l.name || "Your limit",
  scope: l.scope,
  limit: l.limit,
  area: "the floor area set on the report",
  source: { title: "Your own limit, entered in Settings", section: "Your limit", url: "/settings#limits", checked: "" },
  regions: [l.place],
  own: true,
});

/** Each target against this design, the builder's own limits first. `wholeLife` is A1-C4 with every stage counted. */
export function checkTargets(a13: number, wholeLife: number | null, area: number, own: Limit[] = []): TargetResult[] {
  return [...own.map(ownTarget), ...TARGETS].map((t) => {
    const kg = t.scope === "A1-A3" ? a13 : wholeLife;
    if (kg == null || !(area > 0)) return { target: t, value: null, margin: null, meets: null, belowBenchmark: null };
    const value = kg / area;
    const margin = t.limit - Math.round(value);
    return {
      target: t,
      value,
      margin,
      meets: margin >= 0,
      belowBenchmark: t.benchmark ? 100 * (1 - value / t.benchmark) : null,
    };
  });
}

/** Targets for the chosen jurisdiction first; the rest after for reference. */
export function byRelevance(results: TargetResult[], jurisdiction: string): { local: TargetResult[]; other: TargetResult[] } {
  const local = results.filter((r) => r.target.own || r.target.regions.includes(jurisdiction));
  return { local, other: results.filter((r) => !local.includes(r)) };
}

export function resultText(r: TargetResult): string {
  if (r.meets == null) return r.target.scope === "A1-C4" ? "Needs life cycle stages" : "Needs a floor area";
  return r.meets ? `Meets, ${r.margin} under` : `Over by ${-r.margin!}`;
}
