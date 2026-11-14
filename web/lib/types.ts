// Shape of the JSON the takeoff engine sends (src/embodied_carbon/report.py).

export type Status = "measured" | "inferred" | "assumed";

/** "rules": our own drawing reader. "api": the reader plus a model call. */
export type Engine = "rules" | "api" | "hybrid";

export interface BoqRow {
  category: string;
  assembly: string;
  item: string;
  qty: number;
  unit: string;
  material: string;
  kgco2e: number;
  kg_per_unit?: number | null;
  status: Status;
  sheets?: string;
  note?: string;
  factor?: string;
  floor?: string; // "Foundation", "Main", "Second", "Third", "Roof" or "Whole building"
  pages?: number[]; // 1-based PDF pages the quantity was read from
  by?: "rules" | "ai"; // "ai" when Claude filled a gap the drawing rules left
  source?: string; // how the quantity was got, e.g. "1.42 pt wall lines on A101"
}

export interface Swap {
  id: string;
  group: string;
  label: string;
  note: string;
  factor: string;
  saved_kg: number;
  saved_pct: number;
  rows: [number, number][]; // [BoQ row index, kgCO2e after the swap]
}

export interface Gap {
  step?: string;
  lost: string;
  reason: string;
  action?: string;
}

/** One wall the engine measured on a plan, in the plan image's pixels. */
export interface PlanWall {
  id: string;
  kind: "exterior" | "interior";
  type?: string | null; // wall type tag, e.g. W2 or P1
  line: [number, number, number, number];
  length_m: number;
  thickness_mm?: number; // interior: gap between the two drawn faces
}

export interface Plan {
  image: string;
  walls?: PlanWall[]; // engine version 18 on
  interior_by_type_m?: Record<string, number>;
  page?: number; // 1-based PDF page
  origin_pt?: [number, number]; // image's top-left on the page, pt (engine version 20 on)
  zoom?: number; // image px per page pt
  // windows and doors found in the outside walls, in image px (engine version 20 on)
  openings?: { kind: "window" | "door" | "garage"; line: [number, number, number, number]; height_m: number; sill_m: number; height_read?: boolean }[];
  storey?: string; // floor name the BoQ rows use ("Main", "Second")
  width: number;
  height: number;
  outline: [number, number][];
  faces: [number, number, number, number][];
  title: string;
  floor: string;
  perimeter_m: number;
  floor_area_m2: number;
  height_m: number;
  height_source: string;
  interior_m: number;
}

export interface Report {
  version: number;
  name: string;
  module: string;
  total_kg: number;
  floor_area_m2: number;
  intensity: number | null;
  assumed_share: number;
  // low/high over products the drawings leave open (engine ranges.py)
  range?: { low_kg: number; high_kg: number; fixed_kg: number; lines: { row: number; item: string; role: string; kg: number; low: [string, number]; high: [string, number] }[] };
  profile?: { name: string; changed: string[] };
  gaps: Gap[];
  pile_length_m: number;
  pile_length_page?: number | null;
  area_source: string;
  sheets: { sheet_no: string; title: string; page: number }[];
  categories: Record<string, number>;
  boq: BoqRow[];
  swaps: Swap[];
  notes: string[];
  not_counted: string[];
  plans: Plan[];
  cached?: boolean;
  engine?: Engine;
  floors?: string[]; // storey order for the floor slider
  ai_reason?: string; // why AI was or wasn't asked, one line
  api?: { model: string; input_tokens: number; output_tokens: number; cost_usd: number } | null;
  by_floor?: Record<string, number>;
  // main roof slope for the 3D model (engine version 18 on, may be missing)
  roof?: { rise_per_12: number; slope?: string | null; overhang_m?: number | null; plan_area_m2?: number | null } | null;
}

// Things the drawings don't give; the user enters them.
export interface Facts {
  jurisdiction: string;
  area: string; // "" = use the measured floor area
  pile: number;
}

// Swap group -> chosen swap id.
export type ActiveSwaps = Record<string, string | undefined>;
