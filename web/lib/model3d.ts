// 3D model of the building, built from what the takeoff measured: each floor
// plan's outline and walls, stacked at the storey heights the engine read,
// with a slab under each floor and a roof on top. Plain data here (metres,
// y up); components/Model3D.tsx turns it into three.js meshes.
//
// Following the drawings:
// - Floors are stacked where the sheets place them (same spot on the page,
//   as CAD sets are drawn), checked against how well each floor sits on the
//   one below; when the sheets don't line up (two plans on one sheet) the
//   best overlap wins.
// - The roof covers the top floor's real outline plus the read overhang, at
//   the read slope: a hip roof that follows every corner of the plan, a gable
//   or shed when the drawings say so and the floor is a rectangle.
// Not drawn: window and door openings (the takeoff counts them but doesn't
// place them), gable-end wall infill above the eaves.

import { elementOf } from "./elements";
import { floorOf } from "./floors";
import type { Plan, Report } from "./types";
import { floorName, groupKey } from "./walls";

export type Pt = [number, number]; // x, z in metres (z = down the plan image)

interface Base {
  id: string;
  plan: number;
  element: string; // building element id, as the donut groups the carbon
  floor: string; // storey the carbon rows are on: "Foundation", "Main", "Roof"...
}

export type Part =
  | (Base & { kind: "wall"; storey: string; group: string; exterior: boolean; a: Pt; b: Pt; y0: number; h: number; t: number; inward: Pt })
  | (Base & { kind: "slab"; storey: string; poly: Pt[]; y0: number; t: number })
  | (Base & { kind: "roof"; poly: Pt[]; y0: number; rise: number; form: RoofForm; tris: number[]; peak: number });

export type RoofForm = "gable" | "hip" | "shed" | "flat";

/** Roof form the drawings name in the slope text ("4:12 (page 5), gable ASSUMED"). */
export function roofForm(slope?: string | null): Exclude<RoofForm, "flat"> | undefined {
  if (/\bhip/i.test(slope ?? "")) return "hip";
  if (/\b(shed|mono)/i.test(slope ?? "")) return "shed";
  if (/\bgable/i.test(slope ?? "")) return "gable";
  return undefined;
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
const GRID = 0.2; // roof surface mesh, m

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

export const box = (poly: Pt[]) => {
  const xs = poly.map((p) => p[0]);
  const zs = poly.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
};

export function inside([x, z]: Pt, poly: Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * How far a point is from the eaves, measured the way a roof of one slope
 * rises: distance to the nearest side, except behind an inside corner (an
 * L's junction), where the point is on the face of one of the two sides
 * meeting there, so it takes the farther of their lines (the valley).
 */
export function edgeDistance([x, z]: Pt, poly: Pt[]): number {
  const n = poly.length;
  const cw = signedArea(poly) > 0;
  // inside corner: the outline turns away from the inside there
  const reflex = poly.map((p, i) => {
    const a = poly[(i - 1 + n) % n];
    const b = poly[(i + 1) % n];
    const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
    return cw ? cross < -1e-9 : cross > 1e-9;
  });
  let best = Infinity;
  const behind: { line: number; at: number }[] = []; // line distances of sides clamped at an inside corner
  for (let i = 0; i < n; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % n]];
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const L = dx * dx + dz * dz;
    if (!L) continue;
    const t = ((x - a[0]) * dx + (z - a[1]) * dz) / L;
    const line = Math.abs((x - a[0]) * dz - (z - a[1]) * dx) / Math.sqrt(L);
    if (t < 0 && reflex[i]) behind.push({ line, at: i });
    else if (t > 1 && reflex[(i + 1) % n]) behind.push({ line, at: (i + 1) % n });
    else {
      const c = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(x - a[0] - c * dx, z - a[1] - c * dz));
    }
  }
  // behind an inside corner, both its sides: the valley between their faces
  const byCorner = new Map<number, number[]>();
  for (const b of behind) byCorner.set(b.at, [...(byCorner.get(b.at) ?? []), b.line]);
  for (const [at, lines] of byCorner) {
    // only in the wedge behind the corner; elsewhere the corner itself is the nearest point
    const d = lines.length > 1 ? Math.max(...lines) : Math.hypot(x - poly[at][0], z - poly[at][1]);
    best = Math.min(best, d);
  }
  return best;
}

/** Share of `upper` that sits on `lower` (sampled on a 0.25 m grid). */
export function overlap(upper: Pt[], lower: Pt[]): number {
  const b = box(upper);
  const step = Math.max(0.25, Math.max(b.x1 - b.x0, b.z1 - b.z0) / 80);
  let n = 0;
  let on = 0;
  for (let x = b.x0 + step / 2; x < b.x1; x += step)
    for (let z = b.z0 + step / 2; z < b.z1; z += step) {
      if (!inside([x, z], upper)) continue;
      n++;
      if (inside([x, z], lower)) on++;
    }
  return n ? on / n : 0;
}

/** The outline pushed out by `d` on every side (mitred corners). */
export function grow(poly: Pt[], d: number): Pt[] {
  if (!d) return poly;
  const s = signedArea(poly) > 0 ? 1 : -1; // outward normal side
  const n = poly.length;
  const normal = (a: Pt, b: Pt): Pt => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(s * (b[1] - a[1])) / L, (-s * (b[0] - a[0])) / L];
  };
  return poly.map((p, i) => {
    const n1 = normal(poly[(i - 1 + n) % n], p);
    const n2 = normal(p, poly[(i + 1) % n]);
    const k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    const f = k > 0.2 ? d / k : d; // very sharp corners: don't spike
    return [p[0] + (n1[0] + n2[0]) * f, p[1] + (n1[1] + n2[1]) * f];
  });
}

/** Plans in storey order, bottom up. */
function stack(r: Report): { plan: number; storey: string }[] {
  const order = [...ORDER, ...(r.floors ?? [])];
  const rank = (s: string) => (order.indexOf(s) < 0 ? order.length : order.indexOf(s));
  return r.plans
    .map((p, i) => ({ plan: i, storey: floorName(p) }))
    .sort((a, b) => rank(a.storey) - rank(b.storey) || a.plan - b.plan);
}

/** Where a plan's image sits on its page, in metres at the plan's scale. */
function pagePos(plan: Plan, m: number): Pt | null {
  if (!plan.origin_pt || !plan.zoom) return null;
  return [plan.origin_pt[0] * m * plan.zoom, plan.origin_pt[1] * m * plan.zoom];
}

const shift = (poly: Pt[], [dx, dz]: Pt): Pt[] => poly.map(([x, z]) => [x + dx, z + dz]);

/**
 * Offset that sets an upper plan on the one below: as the sheets place it,
 * unless another simple alignment (centres, a shared corner) sits the floor
 * clearly better on the one below.
 */
export function placeOn(raw: Pt[], lower: Pt[], page: Pt | null): { offset: Pt; how: "sheet" | "fit" } {
  const a = box(raw);
  const b = box(lower);
  const cands: { offset: Pt; how: "sheet" | "fit" }[] = [];
  if (page) cands.push({ offset: page, how: "sheet" });
  cands.push({ offset: [(b.x0 + b.x1 - a.x0 - a.x1) / 2, (b.z0 + b.z1 - a.z0 - a.z1) / 2], how: "fit" });
  for (const fx of [0, 1] as const)
    for (const fz of [0, 1] as const)
      cands.push({
        offset: [(fx ? b.x1 - a.x1 : b.x0 - a.x0), (fz ? b.z1 - a.z1 : b.z0 - a.z0)],
        how: "fit",
      });
  const scored = cands.map((c) => ({ ...c, score: overlap(shift(raw, c.offset), lower) }));
  const best = Math.max(...scored.map((c) => c.score));
  // the sheet position wins unless it clearly sits worse
  return scored.find((c) => c.how === "sheet" && c.score >= best - 0.05) ?? scored.find((c) => c.score === best)!;
}

export function buildModel(r: Report): Model {
  const parts: Part[] = [];
  const notes: string[] = [];
  const levels = stack(r);
  if (!levels.length) return { parts, size: [0, 0, 0], notes: ["No floor plan was measured, so there is nothing to build."] };

  let y = 0;
  let lastStorey = "";
  type Placed = { poly: Pt[]; page: Pt | null; offset: Pt };
  let below = null as Placed | null; // first plan of the storey below
  let here = null as Placed | null;
  let right = 0; // right edge of plans placed on this storey
  let top: { plan: number; poly: Pt[]; y: number } | null = null;
  const fits: string[] = [];
  for (const { plan: k, storey } of levels) {
    const plan = r.plans[k];
    const m = metresPerPx(plan);
    if (!m || plan.outline.length < 3) {
      notes.push(`${storey} floor: no measured outline, so it is left out.`);
      continue;
    }
    const raw: Pt[] = plan.outline.map(([x, z]) => [x * m, z * m]);
    const page = pagePos(plan, m);
    const b = box(raw);
    let offset: Pt;
    if (storey === lastStorey && here) {
      const hb = box(here.poly);
      offset = [right + 2 - b.x0, (hb.z0 + hb.z1 - b.z0 - b.z1) / 2]; // a second plan of one storey: beside the first
    } else {
      if (lastStorey) {
        y += levelHeight(r, levels, lastStorey);
        below = here;
      }
      if (!below) {
        offset = [-(b.x0 + b.x1) / 2, -(b.z0 + b.z1) / 2];
      } else {
        // the sheet position, relative to the floor below
        const rel: Pt | null = page && below.page ? [page[0] - below.page[0] + below.offset[0], page[1] - below.page[1] + below.offset[1]] : null;
        const fit = placeOn(raw, below.poly, rel);
        offset = fit.offset;
        if (fit.how === "fit") fits.push(storey.toLowerCase());
      }
    }
    const poly = shift(raw, offset);
    if (storey !== lastStorey) here = { poly, page, offset };
    right = box(poly).x1;
    lastStorey = storey;

    const at = ([x, z]: Pt): Pt => [x * m + offset[0], z * m + offset[1]];
    const h = plan.height_m >= MIN_STOREY ? plan.height_m : 0;
    const ground = storey === levels[0].storey;

    parts.push({
      kind: "slab",
      id: `slab-${k}`,
      plan: k,
      storey,
      element: ground ? "foundations" : "floors",
      floor: ground ? "Foundation" : storey,
      poly,
      y0: y - SLAB_T,
      t: SLAB_T,
    });

    if (h > 0) {
      const cw = signedArea(poly) > 0;
      for (const w of plan.walls ?? []) {
        const a = at([w.line[0], w.line[1]]);
        const b2 = at([w.line[2], w.line[3]]);
        const len = Math.hypot(b2[0] - a[0], b2[1] - a[1]);
        if (len < 0.05) continue;
        const [ux, uz] = [(b2[0] - a[0]) / len, (b2[1] - a[1]) / len];
        // the outline is the outside face; inside of a clockwise (on screen) outline is right of travel
        const inward: Pt = cw ? [-uz, ux] : [uz, -ux];
        const exterior = w.kind === "exterior";
        parts.push({
          kind: "wall",
          id: w.id,
          plan: k,
          storey,
          element: exterior ? "walls" : "interiors",
          floor: storey,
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
      if (!(plan.walls ?? []).length) notes.push(`${storey} floor: this result has no wall-by-wall data. Read the set again to see its walls.`);
      top = { plan: k, poly, y: y + h };
    } else if (top) {
      notes.push(`${storey} floor sits inside the roof (no wall height read), so it has no walls here.`);
    }
  }
  if (fits.length) notes.push(`The ${fits.join(", ")} floor plan sits elsewhere on its sheet, so it is set where it best covers the floor below.`);

  if (top) {
    const rise = r.roof?.rise_per_12 ?? 0;
    const o = r.roof?.overhang_m ?? (rise > 0 ? 0.3 : 0);
    const poly = grow(top.poly, o);
    const said = roofForm(r.roof?.slope);
    const b = box(poly);
    const rect = Math.abs(signedArea(poly)) / ((b.x1 - b.x0) * (b.z1 - b.z0) || 1) > 0.95;
    const form: RoofForm = rise <= 0 ? "flat" : rect && (said === "gable" || said === "shed") ? said : "hip";
    const tris = roofTriangles(poly, top.y, rise, form);
    const peak = tris.length ? Math.max(...tris.filter((_, i) => i % 3 === 1)) - top.y : SLAB_T;
    parts.push({ kind: "roof", id: "roof", plan: top.plan, element: "roof", floor: "Roof", poly, y0: top.y, rise, form, tris, peak });
    if (form === "flat") notes.push("No roof slope written on the drawings, so the roof is drawn flat.");
    else if (said && said !== form) notes.push(`The drawings say ${said}; the top floor isn't a plain rectangle, so the roof is drawn hipped at ${fmtRise(rise)}:12 over its outline.`);
  }

  if (parts.some((p) => p.kind === "wall" && p.exterior)) notes.push("Windows and doors are in the carbon but not cut out of the walls: the drawings give their sizes, not where each one sits.");

  const xs = parts.flatMap((p) => (p.kind === "wall" ? [p.a[0], p.b[0]] : p.poly.map((q) => q[0])));
  const zs = parts.flatMap((p) => (p.kind === "wall" ? [p.a[1], p.b[1]] : p.poly.map((q) => q[1])));
  const ys = parts.map((p) => (p.kind === "wall" ? p.y0 + p.h : p.kind === "roof" ? p.y0 + p.peak : p.y0 + p.t));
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

/**
 * Roof surface triangles (x, y, z per corner) over the roof outline.
 * Hip: every point rises with its distance from the nearest eave, which
 * gives hips and valleys that follow every corner of the outline.
 * Gable / shed: over the rectangle, rising across its short side.
 */
export function roofTriangles(poly: Pt[], y0: number, rise: number, form: RoofForm): number[] {
  if (form === "flat" || rise <= 0) return [];
  const k = rise / 12;
  const b = box(poly);
  if (form !== "hip") {
    const alongX = b.x1 - b.x0 >= b.z1 - b.z0;
    const [u0, u1, v0, v1] = alongX ? [b.x0, b.x1, b.z0, b.z1] : [b.z0, b.z1, b.x0, b.x1];
    const w = (u: number, yy: number, v: number) => (alongX ? [u, yy, v] : [v, yy, u]);
    const [a, bb, c, d] = [w(u0, y0, v0), w(u1, y0, v0), w(u1, y0, v1), w(u0, y0, v1)];
    if (form === "shed") {
      const H = (v1 - v0) * k;
      const [e, f] = [w(u0, y0 + H, v0), w(u1, y0 + H, v0)];
      return [[d, c, f], [d, f, e], [a, e, f], [a, f, bb], [a, d, e], [bb, f, c]].flat(2);
    }
    const H = ((v1 - v0) / 2) * k;
    const [r1, r2] = [w(u0, y0 + H, (v0 + v1) / 2), w(u1, y0 + H, (v0 + v1) / 2)];
    return [[a, r1, r2], [a, r2, bb], [d, c, r2], [d, r2, r1], [a, d, r1], [bb, r2, c]].flat(2);
  }
  // hip: height field on a grid that keeps the outline's own lines, so the eaves stay straight
  const lines = (lo: number, hi: number, cuts: number[]) => {
    const keys = [...new Set([lo, hi, ...cuts].map((v) => Math.round(v * 1000) / 1000))].sort((p, q) => p - q);
    const out: number[] = [];
    for (let i = 0; i < keys.length - 1; i++) {
      const n = Math.max(1, Math.ceil((keys[i + 1] - keys[i]) / GRID));
      for (let j = 0; j < n; j++) out.push(keys[i] + ((keys[i + 1] - keys[i]) * j) / n);
    }
    out.push(keys[keys.length - 1]);
    return out;
  };
  const gx = lines(b.x0, b.x1, poly.map((p) => p[0]));
  const gz = lines(b.z0, b.z1, poly.map((p) => p[1]));
  const hAt = (x: number, z: number) => y0 + edgeDistance([x, z], poly) * k;
  const H = gz.map((z) => gx.map((x) => hAt(x, z)));
  const out: number[] = [];
  for (let j = 0; j < gz.length - 1; j++)
    for (let i = 0; i < gx.length - 1; i++) {
      const [x0, x1, z0, z1] = [gx[i], gx[i + 1], gz[j], gz[j + 1]];
      if (!inside([(x0 + x1) / 2, (z0 + z1) / 2], poly)) continue;
      const a = [x0, H[j][i], z0];
      const bb = [x1, H[j][i + 1], z0];
      const c = [x1, H[j + 1][i + 1], z1];
      const d = [x0, H[j + 1][i], z1];
      // split along the diagonal that matches the height at the cell's middle (keeps hips sharp)
      const mid = hAt((x0 + x1) / 2, (z0 + z1) / 2);
      const ac = Math.abs((a[1] + c[1]) / 2 - mid);
      const bd = Math.abs((bb[1] + d[1]) / 2 - mid);
      if (ac <= bd) out.push(...a, ...c, ...bb, ...a, ...d, ...c);
      else out.push(...a, ...d, ...bb, ...bb, ...d, ...c);
    }
  return out;
}

/** kgCO₂e of a building element, on one storey or the whole house. */
export function elementKg(r: Report, kg: number[], element: string, floor?: string): number {
  let s = 0;
  r.boq.forEach((row, i) => {
    if (elementOf(row.category).id !== element) return;
    if (floor && floorOf(r, i) !== floor) return;
    s += kg[i];
  });
  return s;
}

/** BoQ rows of a model part's element on its floor (walls: their own wall group instead). */
export function partRows(r: Report, part: Part): number[] {
  return r.boq
    .map((_, i) => i)
    .filter((i) => elementOf(r.boq[i].category).id === part.element && floorOf(r, i) === part.floor);
}

/** Does a part belong to the element the charts point at? Windows and doors sit in the outside walls. */
export function partIs(part: Part, element: string): boolean {
  if (element === "openings") return part.kind === "wall" && part.exterior;
  return part.element === element;
}

