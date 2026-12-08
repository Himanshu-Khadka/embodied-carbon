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
  pile_type?: string; // screw pile rows: the type in Report.piles
  stages?: RowStages | null; // engine version 21 on; null = no life cycle data
  // assumed rows: the value the drawings leave open, for the builder to confirm (engine version 24 on)
  ask?: { key: string; question: string; default: string | number; unit?: string | null };
}

/** kgCO2e per unit of quantity for the stages after A1-A3 (engine stages.py). */
export interface RowStages {
  A4: number;
  A5: number; // site waste only; site work is per m² of floor
  B4: number;
  C: number; // C2-C4; demolition (C1) is per m² of floor
  life_years: number;
  replacements: number;
  basis: string; // mass, distance, waste %, life and end of life used, with sources
}

export interface StageRate {
  stage: string; // "A4 C2" when a rate is used by two stages
  what: string;
  value: number;
  unit: string;
  source: string;
  note: string;
}

/** A4-C4 beside the A1-A3 headline (engine version 21 on). */
export interface Stages {
  study_period_years: number;
  modules: { id: string; label: string; kg: number; parts?: Record<string, number> }[];
  total_kg: number;
  site_kg_per_m2: number;
  demolition_kg_per_m2: number;
  not_estimated_kg: number; // A1-A3 of rows with no life cycle data
  not_estimated: string[];
  module_d: string;
  rates: StageRate[];
}

/** Sizes of one screw pile. */
export interface PileSizes {
  od_mm: number; // shaft pipe outside diameter
  wall_mm: number;
  length_m: number;
  helices: number;
  helix_mm: number;
  helix_t_mm: number;
}

/** One screw pile type (engine piles.py): its sizes and where each came from. */
export interface PileType extends PileSizes {
  id: string; // P1, P2 ... (or the schedule's tag)
  label: string; // "Pf 51-100 kN" or "P1 (pile schedule)"
  count: number;
  load_kN: number | null;
  kg_each: number; // steel in one pile
  from: Partial<Record<keyof PileSizes, string>>; // "page 12", "drawings", "profile", "entered" or "assumed"
  row: number | null; // its BoQ row
}

export interface Swap {
  id: string;
  group: string;
  label: string;
  note: string;
  factor: string;
  saved_kg: number; // negative when the swap adds carbon
  saved_pct: number;
  rows: [number, number][]; // [BoQ row index, kgCO2e after the swap]
  direction?: "lower" | "higher"; // engine version 21 on
  cost?: SwapCost | null; // null: a product has no price on file
}

/** Material price change of a swap: retail, no labour (data/factors/costs.csv). */
export interface SwapCost {
  before_cad: number;
  after_cad: number;
  change_cad: number; // negative = cheaper
  rows: [number, number][]; // [BoQ row index, CAD change at the drawing quantity]
  basis: string;
  sources: string[];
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
  model_walls?: [number, number, number, number, number][]; // interior walls as drawn, image px + thickness mm (3D only, engine 23 on)
  walls?: PlanWall[]; // engine version 18 on
  interior_by_type_m?: Record<string, number>;
  page?: number; // 1-based PDF page
  origin_pt?: [number, number]; // image's top-left on the page, pt (engine version 20 on)
  zoom?: number; // image px per page pt
  // windows and doors found in the outside walls, in image px (engine version 20 on)
  openings?: { kind: "window" | "door" | "garage"; line: [number, number, number, number]; height_m: number; sill_m: number; height_read?: boolean }[];
  // stair runs read off the plan, in image px (engine version 24 on): line from the middle of the first tread
  // line to the last, bottom to top when an UP or DN label gave the direction (null: no label)
  stairs?: { line: [number, number, number, number]; width_m: number; treads: number; going_m: number; direction: "up" | "down" | null; risers: number | null }[];
  // hinged interior doors, shut: hinge to latch, in image px (engine version 24 on)
  doors?: { line: [number, number, number, number] }[];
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
  kind?: "drawings" | "list"; // "list": a material list with no drawing set (engine items.py)
  // material list rows marked existing (kept in a renovation): not in the total
  reused?: { total_kg: number; rows: BoqRow[] };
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
  piles?: PileType[]; // engine version 19 on
  // whose carbon factors were used, and the materials that fell back to a Canadian one (engine version 26 on)
  region?: { code: string; name: string; canadian: string[] };
  area_source: string;
  // what the drawing set itself states, to check the measurement against (engine version 24 on)
  area_stated?: { m2: number; page: number; words: string } | null;
  dwellings?: { n: number; page: number; words?: string } | null;
  sheets: { sheet_no: string; title: string; page: number }[];
  categories: Record<string, number>;
  boq: BoqRow[];
  swaps: Swap[];
  notes: string[];
  not_counted: string[];
  plans: Plan[];
  cached?: boolean;
  project_id?: string | null; // set when the report is a saved project
  drawing?: string; // where the kept PDF can be opened (app/api/source); missing when it is not on file
  engine?: Engine;
  floors?: string[]; // storey order for the floor slider
  ai_reason?: string; // why AI was or wasn't asked, one line
  scanned_pages?: number[]; // pages that were pictures, read by OCR + line tracing
  api?: { model: string; input_tokens: number; output_tokens: number; cost_usd: number } | null;
  by_floor?: Record<string, number>;
  // main roof slope for the 3D model (engine version 18 on, may be missing)
  roof?: { rise_per_12: number; slope?: string | null; overhang_m?: number | null; plan_area_m2?: number | null; gable_span_m?: number | null } | null;
  stages?: Stages;
}

// Things the drawings don't give; the user enters them.
export interface Facts {
  jurisdiction: string;
  area: string; // "" = use the measured floor area
  pile: number;
  units?: string; // dwellings; "" = from the set name, else 1
}

// Swap group -> chosen swap id.
export type ActiveSwaps = Record<string, string | undefined>;
