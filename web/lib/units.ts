// Units people buy and swap in. The engine counts boards and rigid insulation as
// volume (m3) and rails as kg; on screen they read as area (m²) of a given
// thickness or spacing, like a supplier quote. Pipes and joists stay in metres.

import type { BoqRow, Swap } from "./types";

export interface Shown {
  unit: string; // unit on screen
  per: number; // engine units per screen unit
  detail?: string; // e.g. "13 mm thick"
}

const NICE: Record<string, string> = { m2: "m²", m3: "m³" };

/** How a BoQ row's quantity is shown. */
export function shownUnit(row: BoqRow): Shown {
  const how = row.source ?? "";
  // "135 m2 x 13 mm; ..." -> board or rigid insulation: area at that thickness
  const board = row.unit === "m3" && how.match(/^\s*[\d.]+ m2 x (\d+(?:\.\d+)?) mm;/);
  if (board && +board[1] > 0) return { unit: "m²", per: +board[1] / 1000, detail: `${board[1]} mm thick` };
  // "135 m2, rails @ 400 mm x 0.83 kg/m; ..." -> area of wall the rails cover
  const rails = row.unit === "kg" && how.match(/^\s*[\d.]+ m2, rails @ (\d+) mm x ([\d.]+) kg\/m/);
  if (rails && +rails[1] > 0 && +rails[2] > 0)
    return { unit: "m²", per: (+rails[2] * 1000) / +rails[1], detail: `rails @ ${rails[1]} mm` };
  // "135 m2 x 140 mm, less the studs" (cavity batts) and "studs and plates in 135 m2
  // of 140 mm framing" (studs): per m² of wall, from the area the engine names
  const wall =
    row.unit === "m3" &&
    (how.match(/^\s*([\d.]+) m2 x (\d+) mm, less the studs/) ?? how.match(/studs and plates in ([\d.]+) m2 of (\d+) mm/));
  if (wall && +wall[1] > 0 && row.qty > 0)
    return { unit: "m²", per: row.qty / +wall[1], detail: `${wall[2]} mm deep, per m² of wall` };
  return { unit: NICE[row.unit] ?? row.unit, per: 1 };
}

/** Quantity in screen units. */
export const toShown = (row: BoqRow, qty: number) => qty / shownUnit(row).per;
/** Screen units back to the engine's. */
export const fromShown = (row: BoqRow, v: number) => v * shownUnit(row).per;

/** kgCO2e per screen unit (per m², per m, ...) for a row's carbon. */
export function kgPer(row: BoqRow, kg: number, qty: number): number | null {
  const q = toShown(row, qty);
  return q > 0 ? kg / q : null;
}

/** A swap in the unit of its biggest row: kgCO2e per unit before and after. */
export function swapPerUnit(rows: BoqRow[], s: Swap): { before: number; after: number; unit: string } | null {
  let best: [number, number] | null = null;
  for (const [i, kg] of s.rows) if (!best || rows[i].kgco2e > rows[best[0]].kgco2e) best = [i, kg];
  if (!best) return null;
  const row = rows[best[0]];
  const q = toShown(row, row.qty);
  if (!(q > 0)) return null;
  return { before: row.kgco2e / q, after: best[1] / q, unit: shownUnit(row).unit };
}
