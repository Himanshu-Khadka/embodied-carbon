import { elementOf } from "./elements";
import type { Report } from "./types";

export const WHOLE = "Whole building";
const ORDER = ["Foundation", "Basement", "Main", "Second", "Third", "Fourth", "Roof", WHOLE];

/** Storey a row belongs to. Older engine reports have no floor field: guess from the part. */
export function floorOf(r: Report, i: number): string {
  const row = r.boq[i];
  if (row.floor) return row.floor;
  const el = elementOf(row.category).id;
  return el === "foundations" ? "Foundation" : el === "roof" ? "Roof" : WHOLE;
}

/** Slider stops, bottom of the house to the top, only storeys that have rows. */
export function floorStops(r: Report): string[] {
  const present = new Set(r.boq.map((_, i) => floorOf(r, i)));
  const order = [...(r.floors ?? []), ...ORDER];
  const rank = (f: string) => (order.indexOf(f) < 0 ? order.length : order.indexOf(f));
  return [...present].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).sort((a, b) => +(a === WHOLE) - +(b === WHOLE));
}

/** Sheet number, its title and PDF page for each sheet a row cites. */
export function sourcesOf(r: Report, i: number): { sheet: string; title: string; page?: number }[] {
  const row = r.boq[i];
  const cited = (row.sheets ?? "").split(/[,;]\s*/).map((s) => s.trim()).filter(Boolean);
  const out = cited.map((no) => {
    const s = r.sheets.find((x) => x.sheet_no === no);
    return { sheet: no, title: s?.title ?? "", page: s?.page };
  });
  // pages the engine names that no cited sheet covers
  for (const p of row.pages ?? []) {
    if (!out.some((o) => o.page === p)) {
      const s = r.sheets.find((x) => x.page === p);
      out.push({ sheet: s?.sheet_no ?? "", title: s?.title ?? "", page: p });
    }
  }
  return out;
}
