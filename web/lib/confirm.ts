// Who stands behind each row's number: the drawings, the builder, or an assumption of ours.
// A drawing set leaves some things open (pile length is set by the piling supplier, "ROOFING PLACEHOLDER").
// Nobody can read those off the drawings, so the builder answers them; an answered row is theirs, not assumed.

import { type PileEdits, sized } from "./piles";
import { why } from "./text";
import type { BoqRow, Report } from "./types";

export type Backing = "drawings" | "yours" | "assumed";

export interface Answers {
  picks: Record<number, number>; // BoQ row -> ratio of the product picked (lib/walls.ts pickRatios)
  piles: PileEdits;
  confirmed: string[]; // open keys the builder confirmed as used
}

/** One thing the drawings leave open, and the rows it decides. */
export interface Open {
  key: string;
  question: string;
  used: string; // the value in use, "" when the question already says it
  rows: number[];
  kg: number;
  done: boolean; // answered or confirmed
}

/** Rows that hang on the same open value share a key: the engine's, or all piles, or the same reason. */
export function openKey(row: BoqRow): string {
  return row.ask?.key ?? (row.pile_type ? "piles" : why(row));
}

export function backing(r: Report, a: Answers): Backing[] {
  const fromProfile = new Set(r.profile?.changed ?? []);
  return r.boq.map((row, i) => {
    if (row.status !== "assumed") return fromProfile.has(row.item) ? "yours" : "drawings";
    if (a.confirmed.includes(openKey(row)) || a.picks[i] != null) return "yours";
    const type = row.pile_type ? r.piles?.find((t) => t.id === row.pile_type) : undefined;
    // a pile row is the builder's once no size of its type is still assumed
    if (type && Object.keys(a.piles).length && !Object.values(sized(type, a.piles).from).includes("assumed")) return "yours";
    return "assumed";
  });
}

/** Everything the drawings leave open, biggest first; answered ones are marked done. */
export function openItems(r: Report, b: Backing[], kg: number[]): Open[] {
  const out = new Map<string, Open>();
  r.boq.forEach((row, i) => {
    if (row.status !== "assumed") return;
    const key = openKey(row);
    const o = out.get(key) ?? { key, question: row.ask?.question ?? why(row), used: row.ask ? `${row.ask.default}${row.ask.unit ? ` ${row.ask.unit}` : ""}` : "", rows: [], kg: 0, done: true };
    o.rows.push(i);
    o.kg += kg[i];
    o.done &&= b[i] === "yours";
    out.set(key, o);
  });
  return [...out.values()].sort((x, y) => y.kg - x.kg);
}

export function shares(b: Backing[], kg: number[]): Record<Backing, number> {
  const out: Record<Backing, number> = { drawings: 0, yours: 0, assumed: 0 };
  b.forEach((x, i) => (out[x] += kg[i]));
  return out;
}

/** Quantities the totals count: a value that is not on the drawings stays out until the builder answers it. */
export function counted(qty: number[], b: Backing[]): number[] {
  return qty.map((q, i) => (b[i] === "assumed" ? 0 : q));
}

/** Which sheets of the set feed at least one row, and which feed none (cover sheets, details, or something missed). */
export function sheetUse(r: Report): { used: (Report["sheets"][number] & { rows: number })[]; unused: Report["sheets"] } {
  const rows = new Map<number, number>();
  for (const row of r.boq) for (const p of new Set(row.pages ?? [])) rows.set(p, (rows.get(p) ?? 0) + 1);
  for (const plan of r.plans) if (plan.page && !rows.has(plan.page)) rows.set(plan.page, 0);
  return {
    used: r.sheets.filter((x) => rows.has(x.page)).map((x) => ({ ...x, rows: rows.get(x.page) ?? 0 })),
    unused: r.sheets.filter((x) => !rows.has(x.page)),
  };
}
