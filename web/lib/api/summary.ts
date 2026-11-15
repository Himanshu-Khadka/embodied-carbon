import type { Report } from "@/lib/types";

// The short answer most integrations want. The full report (every BoQ row,
// plan pictures, walls) is large; ask for it with detail=full.

const r0 = (n: number) => Math.round(n);
const PILE_NAMES = { od_mm: "pipe", length_m: "length", helices: "helices", helix_mm: "helix" } as const;
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface Summary {
  name: string;
  scope: string;
  total_kgco2e: number;
  floor_area_m2: number;
  kgco2e_per_m2: number | null;
  range_kgco2e: { low: number; high: number } | null;
  // A1-A3 (the total above) plus A4-C4 at published default rates; module D not counted
  life_cycle_kgco2e: { stages: Record<string, number>; whole_life: number; study_period_years: number } | null;
  assumed_share: number;
  by_element: Record<string, number>;
  by_floor: Record<string, number> | null;
  top_materials: { material: string; kgco2e: number; share: number }[];
  screw_piles: {
    type: string; label: string; count: number; load_kN: number | null;
    pipe_mm: string; length_m: number; helices: number; helix_mm: number;
    steel_kg_each: number; kgco2e: number | null; assumed: string[];
  }[];
  gaps: { missing: string; reason: string; action?: string }[];
  not_counted: string[];
  read_by: string;
  engine_version: number;
  ai_cost_usd: number;
  note: string;
}

/** BoQ rows without plan pictures: enough for a tool to explain or rebuild the total. */
export function rowsOf(r: Report) {
  return r.boq.map((b) => ({
    element: b.category,
    item: b.item,
    material: b.material,
    qty: r2(b.qty),
    unit: b.unit,
    kgco2e: r0(b.kgco2e),
    status: b.status,
    floor: b.floor ?? null,
    sheets: b.sheets ?? null,
    pages: b.pages ?? [],
    factor: b.factor ?? null,
  }));
}

export function summarize(r: Report): Summary {
  const byMat = new Map<string, number>();
  for (const row of r.boq) byMat.set(row.material, (byMat.get(row.material) ?? 0) + row.kgco2e);
  const total = r.total_kg || 0;
  const top = [...byMat]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([material, kg]) => ({ material, kgco2e: r0(kg), share: total ? r2(kg / total) : 0 }));
  const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r0(v)]));
  return {
    name: r.name,
    scope: `${r.module || "A1-A3"} (cradle to gate), whole building`,
    total_kgco2e: r0(total),
    floor_area_m2: r2(r.floor_area_m2),
    kgco2e_per_m2: r.intensity == null ? null : r2(r.intensity),
    range_kgco2e: r.range ? { low: r0(r.range.low_kg), high: r0(r.range.high_kg) } : null,
    life_cycle_kgco2e: r.stages
      ? {
          stages: Object.fromEntries(r.stages.modules.map((m) => [m.id, r0(m.kg)])),
          whole_life: r0(r.stages.total_kg),
          study_period_years: r.stages.study_period_years,
        }
      : null,
    assumed_share: r2(r.assumed_share),
    by_element: round(r.categories ?? {}),
    by_floor: r.by_floor ? round(r.by_floor) : null,
    top_materials: top,
    screw_piles: (r.piles ?? []).map((t) => ({
      type: t.id,
      label: t.label,
      count: t.count,
      load_kN: t.load_kN,
      pipe_mm: `${t.od_mm} x ${t.wall_mm}`,
      length_m: t.length_m,
      helices: t.helices,
      helix_mm: t.helix_mm,
      steel_kg_each: r2(t.kg_each),
      kgco2e: t.row != null && r.boq[t.row] ? r0(r.boq[t.row].kgco2e) : null,
      assumed: (Object.keys(PILE_NAMES) as (keyof typeof PILE_NAMES)[]).filter((k) => (t.from[k] ?? "assumed") === "assumed").map((k) => PILE_NAMES[k]),
    })),
    gaps: (r.gaps ?? []).map((g) => ({ missing: g.lost, reason: g.reason, ...(g.action ? { action: g.action } : {}) })),
    not_counted: r.not_counted ?? [],
    read_by: r.kind === "list" ? "material list" : r.engine === "hybrid" ? "drawing rules, AI filled gaps" : "drawing rules",
    engine_version: r.version,
    ai_cost_usd: r.api?.cost_usd ?? 0,
    note: r.kind === "list"
      ? "Estimate from the material list as sent. assumed_share is the part of the total that used a default (named on the row); gaps lists rows that could not be counted."
      : "Estimate from the drawings. assumed_share is the part of the total that rests on typical values, not on the drawings; gaps lists what could not be read.",
  };
}
