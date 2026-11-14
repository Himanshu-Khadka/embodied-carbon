// Screw pile sizes in the browser. Same sum as the engine (src/embodied_carbon/piles.py).

import type { PileSizes, PileType, Report } from "./types";

const STEEL_KG_M3 = 7850;

/** Round pipe sizes for pile shafts: [outside diameter, wall] in mm (NPS schedule 40). */
export const STANDARD_PIPES: [number, number][] = [
  [73.0, 5.16],
  [88.9, 5.49],
  [114.3, 6.02],
  [141.3, 6.55],
  [168.3, 7.11],
  [219.1, 8.18],
  [273.1, 9.27],
  [323.9, 9.53],
];

/** Steel in one pile: shaft plus helix plates. */
export function massKg(s: PileSizes): number {
  const od = s.od_mm / 1000;
  const wall = s.wall_mm / 1000;
  const shaft = Math.PI * (od - wall) * wall * s.length_m;
  const helix = s.helices * (Math.PI / 4) * Math.max((s.helix_mm / 1000) ** 2 - od ** 2, 0);
  return (shaft + (helix * s.helix_t_mm) / 1000) * STEEL_KG_M3;
}

/** Changes per type; "all" applies to every type first. */
export type PileEdits = Record<string, Partial<PileSizes>>;

export function sized(t: PileType, edits: PileEdits): PileType {
  const own = { ...edits.all, ...edits[t.id] };
  const keys = Object.keys(own) as (keyof PileSizes)[];
  if (!keys.length) return t;
  const next = { ...t, ...own, from: { ...t.from } };
  for (const k of keys) next.from[k] = "entered";
  next.kg_each = massKg(next);
  return next;
}

/** Quantities with pile rows rescaled to the edited sizes; other rows kept. */
export function withPileEdits(r: Report, qty: number[], edits: PileEdits): number[] {
  const out = [...qty];
  for (const t of r.piles ?? []) {
    if (t.row == null) continue;
    out[t.row] = (r.boq[t.row].qty * sized(t, edits).kg_each) / t.kg_each;
  }
  return out;
}

/** Pipes to offer for a type: the standard list plus its own size if that is not on it. */
export function pipeChoices(t: PileType): [number, number][] {
  const list = [...STANDARD_PIPES];
  if (!list.some(([d, w]) => d === t.od_mm && w === t.wall_mm)) list.push([t.od_mm, t.wall_mm]);
  return list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** Pile types for the CSV, after any changes. */
export function pileCsv(r: Report, edits: PileEdits): string {
  if (!r.piles?.length) return "";
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const keys: (keyof PileSizes)[] = ["od_mm", "wall_mm", "length_m", "helices", "helix_mm", "helix_t_mm"];
  const lines = ["", cell("Screw pile types"), ["type", "label", "piles", ...keys, "steel each kg", ...keys.map((k) => `${k} from`)].map(cell).join(",")];
  for (const t of r.piles.map((p) => sized(p, edits)))
    lines.push([t.id, t.label, t.count, ...keys.map((k) => t[k]), t.kg_each.toFixed(1), ...keys.map((k) => t.from[k] ?? "assumed")].map(cell).join(","));
  return "\n" + lines.join("\n");
}
