// Walls on the plans and the BoQ rows they feed. The engine measures each wall;
// here a changed wall length rescales the rows of its wall type on that floor.

import { floorOf } from "./floors";
import type { BoqRow, Plan, PlanWall, Report } from "./types";

// as the engine's floors.storey_name, for results from before it sent plan.storey
const STOREY: Record<string, string> = { GROUND: "Main", FIRST: "Main", MAIN: "Main", FLOOR: "Main" };

/** "MAIN" / "FLOOR" -> "Main", the floor names the BoQ rows use. */
export const floorName = (plan: Plan) =>
  plan.storey ?? STOREY[plan.floor.toUpperCase()] ?? plan.floor.charAt(0).toUpperCase() + plan.floor.slice(1).toLowerCase();

export interface WallGroup {
  key: string; // "<plan index>|exterior" or "<plan index>|interior|P1"
  plan: number;
  kind: "exterior" | "interior";
  type?: string;
  label: string;
  length_m: number; // as counted by the takeoff
  rows: number[]; // BoQ rows this group's length drives
  walls: PlanWall[];
}

const isExt = (row: BoqRow) => row.category === "Exterior walls";
const isInt = (row: BoqRow) => row.category === "Interior walls";

export function groupKey(planIx: number, w: PlanWall): string {
  return w.kind === "exterior" ? `${planIx}|exterior` : `${planIx}|interior|${w.type ?? ""}`;
}

/** Wall groups of one plan: the outside walls, then each interior wall type. */
export function wallGroups(r: Report, planIx: number): WallGroup[] {
  const plan = r.plans[planIx];
  const walls = plan?.walls ?? [];
  const floor = floorName(plan);
  const onFloor = (i: number) => floorOf(r, i) === floor;
  const all = r.boq.map((_, i) => i);
  const out: WallGroup[] = [];
  const ext = walls.filter((w) => w.kind === "exterior");
  if (ext.length) {
    out.push({
      key: `${planIx}|exterior`,
      plan: planIx,
      kind: "exterior",
      type: ext[0].type ?? undefined,
      label: `Outside walls${ext[0].type ? ` ${ext[0].type}` : ""}`,
      length_m: plan.perimeter_m,
      rows: all.filter((i) => isExt(r.boq[i]) && onFloor(i)),
      walls: ext,
    });
  }
  const types = [...new Set(walls.filter((w) => w.kind === "interior").map((w) => w.type ?? ""))].sort();
  for (const t of types) {
    const ws = walls.filter((w) => w.kind === "interior" && (w.type ?? "") === t);
    const counted = plan.interior_by_type_m?.[t] ?? ws.reduce((a, w) => a + w.length_m, 0);
    out.push({
      key: `${planIx}|interior|${t}`,
      plan: planIx,
      kind: "interior",
      type: t || undefined,
      label: `Interior walls${t ? ` ${t}` : ""}`,
      length_m: counted,
      rows: all.filter((i) => isInt(r.boq[i]) && onFloor(i) && (!t || r.boq[i].assembly === t)),
      walls: ws,
    });
  }
  return out;
}

/** Wall id -> length the user typed (0 = wall taken out). */
export type WallEdits = Record<string, number>;

/** Length of a group after the edits to its walls. */
export function groupLength(g: WallGroup, edits: WallEdits): number {
  let len = g.length_m;
  for (const w of g.walls) if (edits[w.id] != null) len += edits[w.id] - w.length_m;
  return Math.max(len, 0);
}

/** Quantities with every edited wall group rescaled by its new length. */
export function withWallEdits(r: Report, qty: number[], edits: WallEdits): number[] {
  const out = [...qty];
  const touched = new Set<string>();
  r.plans.forEach((p, k) => (p.walls ?? []).forEach((w) => edits[w.id] != null && touched.add(groupKey(k, w))));
  for (const k of new Set([...touched].map((t) => +t.split("|")[0])))
    for (const g of wallGroups(r, k)) {
      if (!touched.has(g.key) || !(g.length_m > 0)) continue;
      const f = groupLength(g, edits) / g.length_m;
      for (const i of g.rows) out[i] = r.boq[i].qty * f;
    }
  return out;
}

/** Products the drawings leave open, per BoQ row: the engine's low and high options. */
export interface Choice {
  key: string; // assembly|item: the same layer on every floor moves together
  role: string;
  options: { name: string; ratio: number }[]; // ratio = kg with this product / kg as assumed
}

export function choices(r: Report): Map<number, Choice> {
  const out = new Map<number, Choice>();
  for (const line of r.range?.lines ?? []) {
    const row = r.boq[line.row];
    if (!row || !(line.kg > 0)) continue;
    const opts = [line.low, line.high]
      .filter(([name], k) => k === 0 || name !== line.low[0])
      .map(([name, kg]) => ({ name, ratio: kg / line.kg }));
    out.set(line.row, { key: `${row.assembly}|${row.item}`, role: line.role, options: opts });
  }
  return out;
}

/** Choice key -> product name picked. */
export type Picks = Record<string, string | undefined>;

/** BoQ row -> kg multiplier for every picked product. */
export function pickRatios(r: Report, picks: Picks): Record<number, number> {
  const out: Record<number, number> = {};
  for (const [row, c] of choices(r)) {
    const name = picks[c.key];
    const o = name ? c.options.find((x) => x.name === name) : undefined;
    if (o) out[row] = o.ratio;
  }
  return out;
}
