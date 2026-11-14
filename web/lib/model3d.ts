// A simple 3D model of the building, built from what the takeoff measured:
// each floor plan's outline and walls, stacked at the storey heights the
// engine read, with a slab under each floor and a roof on top. Plain data
// here (metres, y up); components/Model3D.tsx turns it into three.js meshes.
//
// What is drawn as measured: outline, wall positions and lengths, storey
// heights, roof slope. What is simplified (said in the panel): floors are
// lined up on the centre of their outlines, walls are 200 mm (outside) or
// their drawn face gap (inside), windows and doors are not cut out, and the
// roof is a hip over the top floor's box (flat when the plan isn't close
// to a rectangle).

import { floorOf } from "./floors";
import { elementOf } from "./elements";
import type { Plan, Report } from "./types";
import { floorName, groupKey } from "./walls";

export type Pt = [number, number]; // x, z in metres (z = down the plan image)

export type Part =
  | { kind: "wall"; id: string; plan: number; storey: string; group: string; exterior: boolean; a: Pt; b: Pt; y0: number; h: number; t: number; inward: Pt }
  | { kind: "slab"; id: string; plan: number; storey: string; element: string; poly: Pt[]; y0: number; t: number }
  | { kind: "roof"; id: string; plan: number; poly: Pt[]; y0: number; rise: number; form: RoofForm };

/** Pitched roofs are drawn over the top floor's box; "flat" follows the outline. */
export type RoofForm = "gable" | "hip" | "shed" | "flat";

/** Roof form from the engine's slope text ("4:12 (page 5), gable ASSUMED"). Gable when not said. */
export function roofForm(slope?: string | null): Exclude<RoofForm, "flat"> {
  if (/\bhip/i.test(slope ?? "")) return "hip";
  if (/\b(shed|mono)/i.test(slope ?? "")) return "shed";
  return "gable";
}

export interface Model {
  parts: Part[];
  size: [number, number, number]; // x, y, z extent in metres
  notes: string[];
}

const EXT_T = 0.2; // outside wall drawn thickness, m
const INT_T = 0.12; // interior wall when no face gap was measured
const SLAB_T = 0.25;
const MIN_STOREY = 0.5; // a "storey" lower than this sits inside the roof

const ORDER = ["Foundation", "Basement", "Main", "Second", "Third", "Fourth", "Fifth"];

/** Metres per image pixel for a plan: measured perimeter over drawn outline. */
export function metresPerPx(plan: Plan): number {
  const o = plan.outline;
  let px = 0;
  for (let i = 0; i < o.length; i++) {
    const [a, b] = [o[i], o[(i + 1) % o.length]];
    px += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return px > 0 && plan.perimeter_m > 0 ? plan.perimeter_m / px : 0;
}

/** Signed area (x right, z down): > 0 when the points run clockwise on screen. */
export function signedArea(poly: Pt[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % poly.length]];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

const box = (poly: Pt[]) => {
  const xs = poly.map((p) => p[0]);
  const zs = poly.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
};

/** Plans in storey order, bottom up; plans of the same storey side by side. */
function stack(r: Report): { plan: number; storey: string }[] {
  const order = [...ORDER, ...(r.floors ?? [])];
  const rank = (s: string) => (order.indexOf(s) < 0 ? order.length : order.indexOf(s));
  return r.plans
    .map((p, i) => ({ plan: i, storey: floorName(p) }))
    .sort((a, b) => rank(a.storey) - rank(b.storey) || a.plan - b.plan);
}

export function buildModel(r: Report, roofRise?: number): Model {
  const parts: Part[] = [];
  const notes: string[] = [];
  const levels = stack(r);
  if (!levels.length) return { parts, size: [0, 0, 0], notes: ["No floor plan was measured, so there is nothing to build."] };

  // outlines in metres, each storey centred on the first plan's centre
  let y = 0;
  let lastStorey = "";
  let right = 0; // right edge of the plans placed on this storey
  let top: { plan: number; poly: Pt[]; y: number } | null = null;
  let anyUnscaled = false;
  for (const { plan: k, storey } of levels) {
    const plan = r.plans[k];
    const m = metresPerPx(plan);
    if (!m || plan.outline.length < 3) {
      anyUnscaled = true;
      continue;
    }
    const raw: Pt[] = plan.outline.map(([x, z]) => [x * m, z * m]);
    const b = box(raw);
    let dx = -(b.x0 + b.x1) / 2;
    const dz = -(b.z0 + b.z1) / 2;
    if (storey === lastStorey) {
      dx = right + 2 - b.x0; // a second plan of one storey: set beside the first
    } else if (lastStorey) {
      y += levelHeight(r, levels, lastStorey);
    }
    right = b.x1 + dx;
    lastStorey = storey;

    const at = ([x, z]: Pt): Pt => [x + dx, z + dz];
    const poly = raw.map(at);
    const h = plan.height_m >= MIN_STOREY ? plan.height_m : 0;

    parts.push({
      kind: "slab",
      id: `slab-${k}`,
      plan: k,
      storey,
      element: storey === levels[0].storey ? "foundations" : "floors",
      poly,
      y0: y - SLAB_T,
      t: SLAB_T,
    });

    if (h > 0) {
      // outside walls run along the outline; the outline is the outside face
      const cw = signedArea(poly) > 0;
      for (const w of plan.walls ?? []) {
        const a = at([w.line[0] * m, w.line[1] * m]);
        const b2 = at([w.line[2] * m, w.line[3] * m]);
        const len = Math.hypot(b2[0] - a[0], b2[1] - a[1]);
        if (len < 0.05) continue;
        const [ux, uz] = [(b2[0] - a[0]) / len, (b2[1] - a[1]) / len];
        // inside of a clockwise (on screen) outline is to the right of travel
        const inward: Pt = cw ? [-uz, ux] : [uz, -ux];
        const exterior = w.kind === "exterior";
        parts.push({
          kind: "wall",
          id: w.id,
          plan: k,
          storey,
          group: groupKey(k, w),
          exterior,
          a,
          b: b2,
          y0: y,
          h,
          t: exterior ? EXT_T : w.thickness_mm ? Math.min(Math.max(w.thickness_mm / 1000, 0.08), 0.4) : INT_T,
          inward: exterior ? inward : [0, 0],
        });
      }
      if (!(plan.walls ?? []).length) {
        notes.push(`${storey} floor: this result has no wall-by-wall data, so its walls are not drawn. Read the set again to see them.`);
      }
      top = { plan: k, poly, y: y + h };
    } else if (top) {
      notes.push(`${storey} floor sits inside the roof (no wall height read), so it has no walls here.`);
    }
  }
  if (anyUnscaled) notes.push("A plan with no measured outline was left out.");

  if (top) {
    const rise = roofRise ?? r.roof?.rise_per_12 ?? 0;
    const b = box(top.poly);
    const fill = Math.abs(signedArea(top.poly)) / ((b.x1 - b.x0) * (b.z1 - b.z0) || 1);
    const pitched = rise > 0 && fill > 0.85;
    const form: RoofForm = pitched ? roofForm(r.roof?.slope) : "flat";
    const o = r.roof?.overhang_m ?? 0.3;
    const poly: Pt[] = pitched
      ? [
          [b.x0 - o, b.z0 - o],
          [b.x1 + o, b.z0 - o],
          [b.x1 + o, b.z1 + o],
          [b.x0 - o, b.z1 + o],
        ]
      : top.poly;
    parts.push({ kind: "roof", id: "roof", plan: top.plan, poly, y0: top.y, rise: pitched ? rise : 0, form });
    if (rise > 0 && !pitched) notes.push("Roof drawn flat: the top floor isn't close to a rectangle, so its slopes can't be placed.");
    else if (pitched) notes.push(`Roof drawn as a simple ${form} at ${fmtRise(rise)}:12 over the top floor; real ridges may differ.`);
    else notes.push("No roof slope written on the drawings, so the roof is drawn flat.");
  }

  const xs = parts.flatMap((p) => ("poly" in p ? p.poly.map((q) => q[0]) : [p.a[0], p.b[0]]));
  const zs = parts.flatMap((p) => ("poly" in p ? p.poly.map((q) => q[1]) : [p.a[1], p.b[1]]));
  const ys = parts.map((p) => (p.kind === "wall" ? p.y0 + p.h : p.kind === "roof" ? p.y0 + roofHeight(p) : p.y0 + p.t));
  const size: [number, number, number] = [
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys, 0) - Math.min(...parts.map((p) => p.y0)),
    Math.max(...zs) - Math.min(...zs),
  ];
  return { parts, size, notes };
}

const fmtRise = (x: number) => (Math.round(x * 10) / 10).toString();

/** Height of a storey: the tallest plan of that storey. */
function levelHeight(r: Report, levels: { plan: number; storey: string }[], storey: string): number {
  const hs = levels.filter((l) => l.storey === storey).map((l) => r.plans[l.plan].height_m);
  const h = Math.max(...hs, 0);
  return h >= MIN_STOREY ? h : 0;
}

/** Ridge height above the eaves: half the short side at the slope (all of it for a shed). */
export function roofHeight(p: Extract<Part, { kind: "roof" }>): number {
  if (p.form === "flat") return SLAB_T;
  const b = box(p.poly);
  const across = Math.min(b.x1 - b.x0, b.z1 - b.z0);
  return (p.form === "shed" ? across : across / 2) * (p.rise / 12);
}

/** Triangles (x, y, z per corner) of a pitched roof over its box. */
export function roofTriangles(p: Extract<Part, { kind: "roof" }>): number[] {
  const b = box(p.poly);
  const alongX = b.x1 - b.x0 >= b.z1 - b.z0;
  // local frame: u along the ridge, v across it; back to x, z at the end
  const [u0, u1, v0, v1] = alongX ? [b.x0, b.x1, b.z0, b.z1] : [b.z0, b.z1, b.x0, b.x1];
  const H = roofHeight(p);
  const y = p.y0;
  const half = (v1 - v0) / 2;
  const w = (u: number, yy: number, v: number) => (alongX ? [u, yy, v] : [v, yy, u]);
  const [a, bb, c, d] = [w(u0, y, v0), w(u1, y, v0), w(u1, y, v1), w(u0, y, v1)];
  let tris: number[][][];
  if (p.form === "shed") {
    const [e, f] = [w(u0, y + H, v0), w(u1, y + H, v0)]; // high side along v0
    tris = [[d, c, f], [d, f, e], [a, e, f], [a, f, bb], [a, d, e], [bb, f, c], [a, bb, c], [a, c, d]];
  } else {
    const inset = p.form === "hip" ? Math.min(half, (u1 - u0) / 2) : 0;
    const r1 = w(u0 + inset, y + H, v0 + half);
    const r2 = w(u1 - inset, y + H, v0 + half);
    tris = [[a, r1, r2], [a, r2, bb], [d, c, r2], [d, r2, r1], [a, d, r1], [bb, r2, c], [a, bb, c], [a, c, d]];
  }
  return tris.flat(2);
}

/** kgCO₂e per building element on one storey (or the whole house), for hover cards. */
export function elementKg(r: Report, kg: number[], element: string, storey?: string): number {
  let s = 0;
  r.boq.forEach((row, i) => {
    if (elementOf(row.category).id !== element) return;
    if (storey && floorOf(r, i) !== storey) return;
    s += kg[i];
  });
  return s;
}
