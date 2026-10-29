import type { Report } from "@/lib/types";

// Small made-up report in the engine's shape.
export function report(): Report {
  return {
    version: 8,
    name: "Test_House",
    module: "A1-A3",
    total_kg: 1600,
    floor_area_m2: 100,
    intensity: 16,
    assumed_share: 0.25,
    gaps: [],
    pile_length_m: 6,
    area_source: "measured to outside face",
    sheets: [],
    categories: {},
    notes: [],
    not_counted: [],
    plans: [],
    boq: [
      { category: "Concrete", assembly: "F1", item: "slab", qty: 10, unit: "m3", material: "concrete_25", kgco2e: 1000, kg_per_unit: 100, status: "measured" },
      { category: "Insulation", assembly: "W1", item: "XPS", qty: 20, unit: "m3", material: "xps_insulation", kgco2e: 200, status: "inferred" },
      { category: "Steel", assembly: "P1", item: "screw pile", qty: 12, unit: "m", material: "steel_pipe", kgco2e: 400, kg_per_unit: 33.3333, status: "assumed" },
    ],
    swaps: [
      { id: "xps_eps", group: "xps", label: "XPS -> EPS", note: "", factor: "", saved_kg: 150, saved_pct: 0.09, rows: [[1, 50]] },
    ],
  };
}
