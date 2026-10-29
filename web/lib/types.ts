// Shape of the JSON the takeoff engine sends (src/embodied_carbon/report.py).

export type Status = "measured" | "inferred" | "assumed";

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

export interface Plan {
  image: string;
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
  gaps: Gap[];
  pile_length_m: number;
  area_source: string;
  sheets: { sheet_no: string; title: string; page: number }[];
  categories: Record<string, number>;
  boq: BoqRow[];
  swaps: Swap[];
  notes: string[];
  not_counted: string[];
  plans: Plan[];
  cached?: boolean;
}

// Things the drawings don't give; the user enters them.
export interface Facts {
  jurisdiction: string;
  area: string; // "" = use the measured floor area
  pile: number;
}

// Swap group -> chosen swap id.
export type ActiveSwaps = Record<string, string | undefined>;
