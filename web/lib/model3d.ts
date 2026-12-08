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
// - Interior walls are joined up for the picture (lib/tidywalls.ts): run on
//   to the wall they meet, doorways get a header, loose bits are left out.

import { elementOf } from "./elements";
import { floorOf } from "./floors";
import { type LooseWall, tidyWalls } from "./tidywalls";
import type { Plan, PlanWall, Report } from "./types";
import { floorName, groupKey } from "./walls";

export type Pt = [number, number]; // x, z in metres (z = down the plan image)

interface Base {
  id: string;
  plan: number;
  element: string; // building element id, as the donut groups the carbon
  floor: string; // storey the carbon rows are on: "Foundation", "Main", "Roof"...
  rows?: number[]; // its own BoQ rows, when they are not simply its element's rows on its floor
}

/** One step of a stair: the tread between two tread lines (a, b: their middles), its top at y. */
export interface Step {
  a: Pt;
  b: Pt;
  y: number;
}

/** A window or door cut out of a wall: along the wall from its start (u, m) and up from its base (v, m). */
export interface Hole {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

export type OpeningType = "window" | "door" | "garage";

export type Part =
  | (Base & { kind: "wall"; storey: string; group: string; exterior: boolean; a: Pt; b: Pt; y0: number; h: number; t: number; inward: Pt; holes: Hole[] })
  | (Base & { kind: "opening"; storey: string; type: OpeningType; wall: string; a: Pt; b: Pt; y0: number; h: number; t: number; inward: Pt; read: boolean; interior?: boolean })
  | (Base & { kind: "gable"; storey: string; tris: number[]; area: number })
  | (Base & { kind: "slab"; storey: string; poly: Pt[]; hole?: Pt[]; y0: number; t: number; read?: boolean }) // read: its depth is the one on the drawings
  | (Base & { kind: "stair"; storey: string; steps: Step[]; w: number; y0: number; rise: number; risers: number; written: boolean })
  | (Base & { kind: "piles"; storey: string; at: Pt[]; r: number; len: number; y0: number; assumed: boolean })
  | (Base & { kind: "roof"; poly: Pt[]; y0: number; rise: number; form: RoofForm; tris: number[]; peak: number });

export type RoofForm = "gable" | "hip" | "shed" | "flat";

/** Roof form the drawings name in the slope text ("4:12 (page 5), gable ASSUMED"). */
export function roofForm(slope?: string | null): Exclude<RoofForm, "flat"> | undefined {
  if (/\bhip/i.test(slope ?? "")) return "hip";
  if (/\b(shed|mono)/i.test(slope ?? "")) return "shed";
  if (/\bgable/i.test(slope ?? "")) return "gable";
  return undefined;
}

/** A floor plan sheet laid on its floor, so the model can be checked against the drawing. */
export interface Sheet {
  plan: number;
  slab: string; // id of the slab it lies on
  image: string; // the plan image (data URL)
  x0: number; // where the image's top-left corner lands, m
  z0: number;
  w: number; // image size, m
  h: number;
}

export interface Model {
  parts: Part[];
  sheets: Sheet[];
  size: [number, number, number]; // x, y, z extent in metres
  notes: string[];
}

const EXT_T = 0.2; // outside wall drawn thickness, m
const INT_T = 0.12; // interior wall when no face gap was measured
const SLAB_T = 0.25;
const MIN_STOREY = 0.5; // a "storey" lower than this sits inside the roof
const GRID = 0.2; // roof surface mesh, m
const ROOF_T = 0.2; // roof build-up seen at the fascia, m
const PARAPET_H = 0.3; // flat roofs: low parapet round the edge
const DOOR_H = 2.03; // interior doorway (6'8" door)
const TYPICAL_RISER = 0.19; // riser height when no STAIRS note gives the count, m
const TURN = 2.0; // stair runs whose ends are this close turn into each other (winders, a landing), m
const WHOLE = 0.75; // a run with this share of the flight's risers is the whole flight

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

/** An outline's corners, each once: a ring closed by repeating its first corner makes zero-length sides. */
function corners(outline: Pt[]): Pt[] {
  const same = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
  const out = outline.filter((p, i) => i === 0 || !same(p, outline[i - 1]));
  if (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  return out;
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
  const sheets: Sheet[] = [];
  const notes: string[] = [];
  const levels = stack(r);
  if (!levels.length) return { parts, sheets: [], size: [0, 0, 0], notes: ["No floor plan was measured, so there is nothing to build."] };

  let y = 0;
  let lastStorey = "";
  type Placed = { poly: Pt[]; page: Pt | null; offset: Pt };
  let below = null as Placed | null; // first plan of the storey below
  let here = null as Placed | null;
  let right = 0; // right edge of plans placed on this storey
  let top: { plan: number; poly: Pt[]; y: number } | null = null;
  const fits: string[] = [];
  const storeys: { storey: string; plan: number; y: number; h: number; runs: PlanRun[] }[] = []; // for the stairs between them
  for (const { plan: k, storey } of levels) {
    const plan = r.plans[k];
    const m = metresPerPx(plan);
    const outline = corners(plan.outline);
    if (!m || outline.length < 3) {
      notes.push(`${storey} floor: no measured outline, so it is left out.`);
      continue;
    }
    const raw: Pt[] = outline.map(([x, z]) => [x * m, z * m]);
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
    const floorRuns = (plan.stairs ?? []).map((st): PlanRun => {
      const [a, b] = [at([st.line[0], st.line[1]]), at([st.line[2], st.line[3]])];
      return { run: { a, b, w: st.width_m, n: st.treads, going: st.going_m, known: st.direction !== null, lower: false, upper: false }, direction: st.direction, risers: st.risers };
    });
    const level = storeys.find((x) => x.storey === storey);
    if (level) level.runs.push(...floorRuns);
    else storeys.push({ storey, plan: k, y, h, runs: floorRuns });

    if (plan.image && plan.width && plan.height)
      sheets.push({ plan: k, slab: `slab-${k}`, image: plan.image, x0: offset[0], z0: offset[1], w: plan.width * m, h: plan.height * m });
    // the ground slab and grade beam at the sizes the takeoff read; without them, one plain slab
    const found = ground ? foundationOf(r) : null;
    const slabT = found?.slab.depth ?? SLAB_T;
    const base = { plan: k, storey, element: "foundations", floor: "Foundation" };
    const piles = r.piles ?? [];
    const count = piles.reduce((n, t) => n + t.count, 0);
    // the beam and the piles carry their own rows; the slab keeps the rest of the foundation
    const apart = [...(found?.beam.rows ?? []), ...r.boq.flatMap((row, i) => (count > 0 && row.category === "Screw piles" ? [i] : []))];
    const rest = r.boq.flatMap((row, i) => (elementOf(row.category).id === "foundations" && floorOf(r, i) === "Foundation" && !apart.includes(i) ? [i] : []));
    parts.push({
      kind: "slab",
      id: `slab-${k}`,
      plan: k,
      storey,
      element: ground ? "foundations" : "floors",
      floor: ground ? "Foundation" : storey,
      poly,
      y0: y - slabT,
      t: slabT,
      ...(ground && apart.length ? { rows: rest } : {}),
      ...(found ? { read: true } : {}),
    });
    if (found && found.beam.depth > slabT) {
      // the beam runs under the outside walls: its plan area over the perimeter is its width
      const width = Math.min(Math.max(found.beam.area / plan.perimeter_m, 0.2), 0.8);
      parts.push({ ...base, kind: "slab", id: `beam-${k}`, poly, hole: grow(poly, -width), y0: y - found.beam.depth, t: found.beam.depth - slabT, rows: found.beam.rows, read: true });
    }
    if (count > 0 && k === levels[0].plan) {
      // the count is read; the drawings' pile places are not, so they stand evenly along the outside walls
      parts.push({
        ...base,
        kind: "piles",
        id: "piles",
        at: alongOutline(grow(poly, -0.15), count),
        r: piles[0].od_mm / 2000,
        len: piles[0].length_m,
        y0: y - (found?.beam.depth ?? slabT),
        assumed: piles.some((t) => t.from.length_m === "assumed"),
        rows: r.boq.flatMap((row, i) => (row.category === "Screw piles" ? [i] : [])),
      });
      notes.push(`${count} screw piles stand evenly along the outside walls: their number is read from the drawings, their places are not.`);
    }

    if (h > 0) {
      const cw = signedArea(poly) > 0;
      const loose: LooseWall[] = [];
      const byId = new Map<string, PlanWall>();
      const outside: Pt[][] = []; // outline sides that have a measured wall
      const wall = (w: PlanWall, a: Pt, b2: Pt, t: number, inward: Pt, holes: Hole[]): void => {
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
          t,
          inward,
          holes,
        });
      };
      // interior walls read off the drawing as a person reads it (engine model_walls.py);
      // each takes the wall type of the nearest measured wall, so a click shows its carbon
      const drawn = drawnWalls(plan, k, at);
      for (const w of drawn) {
        loose.push(w.loose);
        byId.set(w.wall.id, w.wall);
      }
      for (const w of plan.walls ?? []) {
        const a = at([w.line[0], w.line[1]]);
        const b2 = at([w.line[2], w.line[3]]);
        const len = Math.hypot(b2[0] - a[0], b2[1] - a[1]);
        if (len < 0.05) continue;
        if (w.kind !== "exterior") {
          if (drawn.length) continue; // the walls as drawn stand in for the measured pieces
          const t = w.thickness_mm ? Math.min(Math.max(w.thickness_mm / 1000, 0.08), 0.4) : INT_T;
          loose.push({ id: w.id, a, b: b2, t });
          byId.set(w.id, w);
          continue;
        }
        outside.push([a, b2]);
        wall(w, a, b2, EXT_T, inwardOf(a, b2, cw), []);
      }
      // outline sides too short for the takeoff to list (jogs, corner returns): drawn so the shell has no slots
      if (outside.length) {
        const host = (plan.walls ?? []).find((w) => w.kind === "exterior")!;
        poly.forEach((a, i) => {
          const b2 = poly[(i + 1) % poly.length];
          if (Math.hypot(b2[0] - a[0], b2[1] - a[1]) < 0.01) return;
          const near = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.03;
          if (outside.some(([p, q]) => (near(p, a) && near(q, b2)) || (near(p, b2) && near(q, a)))) return;
          wall({ ...host, id: `${k}-side${i}` }, a, b2, EXT_T, inwardOf(a, b2, cw), []);
        });
      }
      // interior walls joined up at doors, corners and the outside wall (see tidywalls.ts)
      const tidy = tidyWalls(loose, poly, EXT_T);
      for (const tw of tidy.walls) {
        const doorTop = Math.min(DOOR_H, h - 0.25);
        const holes = doorTop > 0.5 ? tw.doors.map((d) => ({ u0: d.u0, u1: d.u1, v0: 0, v1: doorTop })) : [];
        wall({ ...byId.get(tw.id)!, id: tw.id }, tw.a, tw.b, tw.t, [0, 0], holes);
      }
      for (const fw of tidy.free) wall(byId.get(fw.id)!, fw.a, fw.b, fw.t, [0, 0], []);
      // windows and doors found on the plan go into the outside wall they sit in
      const ext = parts.filter((p): p is Extract<Part, { kind: "wall" }> => p.kind === "wall" && p.plan === k && p.exterior);
      (plan.openings ?? []).forEach((o, n) => {
        const a = at([o.line[0], o.line[1]]);
        const b2 = at([o.line[2], o.line[3]]);
        const host = ext
          .map((w) => ({ w, u: along(w, a), v: along(w, b2) }))
          .find(({ w, u, v }) => u.off < 0.3 && v.off < 0.3 && Math.min(u.t, v.t) > -0.15 && Math.max(u.t, v.t) < wallLen(w) + 0.15);
        if (!host) return;
        const { w } = host;
        const u0 = Math.max(Math.min(host.u.t, host.v.t), 0.05);
        const u1 = Math.min(Math.max(host.u.t, host.v.t), wallLen(w) - 0.05);
        const v0 = Math.min(o.sill_m, h - 0.3);
        const v1 = Math.min(v0 + o.height_m, h - 0.1);
        if (u1 - u0 < 0.2 || v1 - v0 < 0.2) return;
        w.holes.push({ u0, u1, v0, v1 });
        const dir: Pt = [(w.b[0] - w.a[0]) / wallLen(w), (w.b[1] - w.a[1]) / wallLen(w)];
        parts.push({
          kind: "opening",
          id: `${w.id}-o${n}`,
          plan: k,
          storey,
          element: "openings",
          floor: storey,
          type: o.kind,
          wall: w.id,
          a: [w.a[0] + dir[0] * u0, w.a[1] + dir[1] * u0],
          b: [w.a[0] + dir[0] * u1, w.a[1] + dir[1] * u1],
          y0: y + v0,
          h: v1 - v0,
          t: w.t,
          inward: w.inward,
          read: !!o.height_read,
        });
      });
      // hinged interior doors where the plan draws a leaf and its swing: a framed door, cut into the wall it sits in
      const doorTop = Math.min(DOOR_H, h - 0.25);
      const inner = parts.filter((p): p is Extract<Part, { kind: "wall" }> => p.kind === "wall" && p.plan === k && !p.exterior);
      (plan.doors ?? []).forEach((d, n) => {
        const a = at([d.line[0], d.line[1]]);
        const b2 = at([d.line[2], d.line[3]]);
        const wide = Math.hypot(b2[0] - a[0], b2[1] - a[1]);
        if (wide < 0.5 || wide > 1.2 || doorTop < 1) return;
        const host = inner
          .map((w) => ({ w, u: along(w, a), v: along(w, b2) }))
          .find(({ w, u, v }) => Math.max(u.off, v.off) < w.t / 2 + 0.1 && Math.min(u.t, v.t) > -0.15 && Math.max(u.t, v.t) < wallLen(w) + 0.15);
        if (host) {
          const [u0, u1] = [Math.max(Math.min(host.u.t, host.v.t), 0), Math.min(Math.max(host.u.t, host.v.t), wallLen(host.w))];
          // the doorway the wall's own break gave (tidywalls) makes way for the door as drawn
          host.w.holes = [...host.w.holes.filter((x) => x.u1 < u0 || x.u0 > u1), { u0, u1, v0: 0, v1: doorTop }];
        }
        parts.push({
          kind: "opening",
          id: `${k}-door${n}`,
          plan: k,
          storey,
          element: "interiors",
          floor: storey,
          rows: [], // drawn only: the takeoff has no row for interior doors
          type: "door",
          wall: host?.w.id ?? "",
          a,
          b: b2,
          y0: y,
          h: doorTop,
          t: host?.w.t ?? INT_T,
          inward: [0, 0],
          read: false,
          interior: true,
        });
      });
      if (!(plan.walls ?? []).length) notes.push(`${storey} floor: this result has no wall-by-wall data. Read the set again to see its walls.`);
      top = { plan: k, poly, y: y + h };
    } else if (top) {
      notes.push(`${storey} floor sits inside the roof (no wall height read), so it has no walls here.`);
    }
  }
  if (fits.length) notes.push(`The ${fits.join(", ")} floor plan sits elsewhere on its sheet, so it is set where it best covers the floor below.`);

  // stairs: each storey's runs that go up, with the runs the storey above shows coming up to it
  const spent = new Set<PlanRun>(); // runs already built as the top of the flight below
  let lost = 0;
  storeys.forEach((lo, i) => {
    const hi = storeys[i + 1];
    if (!hi || lo.h <= 0) return;
    const lower = lo.runs.filter((x) => x.direction !== "down" && !spent.has(x));
    const upper = hi.runs.filter((x) => x.direction !== "up");
    if (!lower.length && !upper.length) return;
    const written = [...lower, ...upper].find((x) => x.risers)?.risers ?? null;
    const built = flights(
      lower.map((x) => ({ ...x.run, lower: true })),
      upper.map((x) => ({ ...x.run, upper: true })),
      lo.h,
      written,
    );
    built.used.forEach((n) => spent.add(upper[n]));
    lost += built.lost;
    built.flights.forEach((f, n) =>
      parts.push({
        kind: "stair",
        id: `stair-${lo.plan}-${n}`,
        plan: lo.plan,
        storey: lo.storey,
        element: "stairs", // no such element in the charts: stairs carry no carbon
        floor: lo.storey,
        rows: [], // drawn only: the drawings give no stair build-up to measure
        steps: f.steps.map((st) => ({ ...st, y: lo.y + st.y })),
        w: f.w,
        y0: lo.y,
        rise: f.rise,
        risers: f.risers,
        written: written !== null,
      }),
    );
  });
  const stairs = parts.filter((p) => p.kind === "stair").length;
  if (stairs)
    notes.push(
      `${stairs} stair flight${stairs > 1 ? "s" : ""} drawn from the tread lines on the plans. Winders and landings between runs are not drawn, and stairs carry no carbon here: the drawings give no stair build-up to measure.`,
    );
  if (lost) notes.push(`${lost} stair run${lost > 1 ? "s" : ""} could not be placed (no UP or DN label and no matching run on the next floor), so ${lost > 1 ? "they are" : "it is"} not drawn.`);

  if (top) {
    const rise = r.roof?.rise_per_12 ?? 0;
    const k = rise / 12;
    const o = r.roof?.overhang_m ?? (rise > 0 ? 0.3 : 0);
    const poly = grow(top.poly, o);
    const said = roofForm(r.roof?.slope);
    const b = box(poly);
    const rect = Math.abs(signedArea(poly)) / ((b.x1 - b.x0) * (b.z1 - b.z0) || 1) > 0.95;
    const form: RoofForm = rise <= 0 ? "flat" : rect && (said === "gable" || said === "shed") ? said : "hip";
    // the eaves drop below the wall top by the overhang's run, so the roof sits on the walls
    const eave = top.y - o * k;
    // a gable end as wide as the long side: the ridge runs across the short side
    const span = r.roof?.gable_span_m;
    const [lo, hi] = [Math.min(b.x1 - b.x0, b.z1 - b.z0), Math.max(b.x1 - b.x0, b.z1 - b.z0)];
    const turn = form === "gable" && !!span && Math.abs(span - hi) < Math.abs(span - lo);
    const tris = roofTriangles(poly, eave, rise, form, turn);
    const peak = (tris.length ? Math.max(...tris.filter((_, i) => i % 3 === 1)) : top.y + PARAPET_H) - top.y;
    const storey = parts.find((p) => p.plan === top!.plan && p.kind === "slab");
    parts.push({ kind: "roof", id: "roof", plan: top.plan, element: "roof", floor: "Roof", poly, y0: eave, rise, form, tris, peak });
    if (form === "gable" || form === "shed") {
      const g = gableTriangles(box(top.poly), top.y, k, form, turn);
      parts.push({ kind: "gable", id: "gable", plan: top.plan, storey: storey?.kind === "slab" ? storey.storey : "", element: "walls", floor: storey?.kind === "slab" ? storey.storey : "", tris: g.tris, area: g.area });
    }
    if (form === "flat") notes.push("No roof slope written on the drawings, so the roof is drawn flat with a low parapet.");
    else if (said && said !== form) notes.push(`The drawings say ${said}; the top floor isn't a plain rectangle, so the roof is drawn hipped at ${fmtRise(rise)}:12 over its outline.`);
    else if (!said) notes.push(`No roof shape written on the drawings, so the roof is drawn hipped at ${fmtRise(rise)}:12 over the top floor.`);
  }

  const openings = parts.filter((p) => p.kind === "opening" && !p.interior);
  const doors = parts.filter((p) => p.kind === "opening" && p.interior).length;
  if (doors) notes.push(`${doors} interior door${doors > 1 ? "s" : ""} drawn where the plans show a door leaf and its swing; they carry no carbon here (the takeoff has no row for them).`);
  const plansWithWalls = r.plans.filter((p) => (p.walls ?? []).some((w) => w.kind === "exterior"));
  if (plansWithWalls.length && !plansWithWalls.some((p) => p.openings)) {
    notes.push("This result has no window positions. Read the set again to see windows and doors in the walls.");
  } else if (openings.length) {
    const typical = openings.filter((p) => p.kind === "opening" && !p.read).length;
    notes.push(
      `${openings.length} windows and doors placed where the plans break the walls${typical ? `; ${typical} without a size label use typical heights` : ", sizes from the plan labels"}.`,
    );
  }

  if (!parts.length) return { parts, sheets, size: [0, 0, 0], notes }; // no floor had an outline
  const flat = parts.filter((p): p is Exclude<Part, { kind: "gable" | "stair" | "piles" }> => p.kind !== "gable" && p.kind !== "stair" && p.kind !== "piles");
  const xs = flat.flatMap((p) => ("poly" in p ? p.poly.map((q) => q[0]) : [p.a[0], p.b[0]]));
  const zs = flat.flatMap((p) => ("poly" in p ? p.poly.map((q) => q[1]) : [p.a[1], p.b[1]]));
  const ys = flat.map((p) => (p.kind === "roof" ? p.y0 + p.peak : p.kind === "slab" ? p.y0 + p.t : p.y0 + p.h));
  const size: [number, number, number] = [
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys, 0) - Math.min(...flat.map((p) => p.y0)),
    Math.max(...zs) - Math.min(...zs),
  ];
  return { parts, sheets, size, notes };
}

const fmtRise = (x: number) => (Math.round(x * 10) / 10).toString();

/**
 * Grade beam and ground slab as the takeoff read them: plan area and depth from
 * the note on each Concrete row ("18.3 m2 x 1200 mm"), with the rows that go
 * with it. Null when the foundation was not read off the drawings (assumed).
 */
export function foundationOf(r: Report): Record<"beam" | "slab", { area: number; depth: number; rows: number[] }> | null {
  const read = (item: string, also: string[]) => {
    const i = r.boq.findIndex((row) => row.category === "Concrete" && row.item === item && row.status !== "assumed");
    const m = i < 0 ? null : /^([\d.]+) m2 x (\d+) mm$/.exec(r.boq[i].note ?? "");
    if (!m) return null;
    return { area: Number(m[1]), depth: Number(m[2]) / 1000, rows: [i, ...r.boq.flatMap((row, n) => (also.includes(row.category) ? [n] : []))] };
  };
  const beam = read("Grade beam", ["Rebar", "Foundation insulation"]);
  const slab = read("Slab on grade", []);
  return beam && slab ? { beam, slab } : null;
}

/** `n` points spread evenly along a closed outline. */
function alongOutline(poly: Pt[], n: number): Pt[] {
  const sides = poly.map((a, i): [Pt, Pt, number] => {
    const b = poly[(i + 1) % poly.length];
    return [a, b, Math.hypot(b[0] - a[0], b[1] - a[1])];
  });
  const step = sides.reduce((s, x) => s + x[2], 0) / n;
  const out: Pt[] = [];
  let [walked, next] = [0, step / 2];
  for (const [a, b, L] of sides) {
    for (; L > 0 && next <= walked + L && out.length < n; next += step) {
      const f = (next - walked) / L;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    walked += L;
  }
  return out;
}

/**
 * A stair run in model metres: the middles of its first (a) and last (b) tread
 * lines. `known`: a runs up to b (an UP or DN label said so). `lower`: seen on
 * the plan the flight starts from; `upper`: on the plan it arrives at.
 */
export interface Run {
  a: Pt;
  b: Pt;
  w: number;
  n: number; // tread lines
  going: number;
  known: boolean;
  lower: boolean;
  upper: boolean;
}
interface PlanRun {
  run: Run;
  direction: "up" | "down" | null;
  risers: number | null;
}
export interface Flight {
  steps: Step[]; // y from the lower floor
  w: number;
  rise: number;
  risers: number;
}

const gap = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/**
 * One straight run seen on both plans: the plan below shows its foot up to
 * the cut line, the plan above the rest or all of it. Null when the two are
 * not in one line.
 */
function joined(u: Run, h: Run): Run | null {
  const ax = Math.abs(u.b[0] - u.a[0]) >= Math.abs(u.b[1] - u.a[1]) ? 0 : 1; // the way the run goes
  if ((Math.abs(h.b[0] - h.a[0]) >= Math.abs(h.b[1] - h.a[1]) ? 0 : 1) !== ax) return null;
  if (Math.abs(u.a[1 - ax] - h.a[1 - ax]) > Math.min(u.w, h.w) / 2) return null;
  const [u0, u1] = [Math.min(u.a[ax], u.b[ax]), Math.max(u.a[ax], u.b[ax])];
  const [h0, h1] = [Math.min(h.a[ax], h.b[ax]), Math.max(h.a[ax], h.b[ax])];
  if (Math.max(u0, h0) - Math.min(u1, h1) > 4 * u.going) return null; // far apart: two stairs in one line
  const [lo, hi] = [Math.min(u0, h0), Math.max(u1, h1)];
  // which end is the foot: a label on either plan, else the end the lower plan's part lies at
  const mid = (u0 + u1) / 2 - (lo + hi) / 2;
  const up = u.known ? u.b[ax] > u.a[ax] : h.known ? h.b[ax] > h.a[ax] : Math.abs(mid) > 0.1 * (hi - lo) ? mid < 0 : null;
  const at = (v: number): Pt => (ax === 0 ? [v, h.a[1]] : [h.a[0], v]);
  const n = Math.round((hi - lo) / u.going) + 1;
  return { a: at(up === false ? hi : lo), b: at(up === false ? lo : hi), w: Math.max(u.w, h.w), n, going: (hi - lo) / (n - 1), known: up !== null, lower: true, upper: true };
}

/**
 * The flights between two floors, from the runs the two plans show.
 * `lower`: runs on the plan below (going up from it); `upper`: runs on the plan
 * above (coming up to it); `H`: storey height; `written`: risers in the
 * STAIRS note, if any. A flight is one run, or a chain of runs that turn into
 * each other; each tread line is one riser, and risers the plans show no line
 * for (winders, a landing) are counted at the turns.
 * Also returns which `upper` runs were built, and how many runs could not be placed.
 */
export function flights(lower: Run[], upper: Run[], H: number, written: number | null): { flights: Flight[]; used: Set<number>; lost: number } {
  const N = written ?? Math.max(2, Math.round(H / TYPICAL_RISER));
  const source = new Map<Run, number[]>(); // a run -> the upper runs in it
  const runs: Run[] = [];
  const taken = new Set<number>();
  for (const u of lower) {
    let cur = u;
    const from: number[] = [];
    upper.forEach((h, n) => {
      const j = taken.has(n) ? null : joined(cur, h);
      if (!j) return;
      cur = j;
      taken.add(n);
      from.push(n);
    });
    runs.push(cur);
    source.set(cur, from);
  }
  upper.forEach((h, n) => {
    if (taken.has(n)) return;
    runs.push(h);
    source.set(h, [n]);
  });
  const turned = (x: Run): Run => {
    const t = { ...x, a: x.b, b: x.a };
    source.set(t, source.get(x) ?? []);
    return t;
  };

  const out: Flight[] = [];
  const used = new Set<number>();
  let lost = 0;
  const build = (chain: Run[]) => {
    const lines = chain.reduce((s, x) => s + x.n, 0);
    const [foot, head] = [chain[0].lower, chain[chain.length - 1].upper];
    // foot to head in one run: its own lines are the risers; in several: the risers with no tread line sit at the turns
    const total = foot && head && chain.length === 1 ? lines : Math.max(N, lines);
    const spare = foot && head && chain.length > 1 ? (total - lines) / (chain.length - 1) : 0;
    const rise = H / total;
    const steps: Step[] = [];
    let before = foot ? 0 : total - lines; // risers below this run
    chain.forEach((x, c) => {
      for (let j = 0; j < x.n - 1; j++) {
        const p = (f: number): Pt => [x.a[0] + (x.b[0] - x.a[0]) * f, x.a[1] + (x.b[1] - x.a[1]) * f];
        steps.push({ a: p(j / (x.n - 1)), b: p((j + 1) / (x.n - 1)), y: (before + j + 1) * rise });
      }
      before += x.n + Math.round((c + 1) * spare) - Math.round(c * spare);
      for (const n of source.get(x) ?? []) used.add(n);
    });
    out.push({ steps, w: Math.max(...chain.map((x) => x.w)), rise, risers: total });
  };

  const free = new Set(runs.filter((x) => x.n < WHOLE * N));
  for (const x of runs) {
    if (free.has(x)) continue;
    if (x.known) build([x]); // the whole flight in one run
    else lost++;
  }
  /** The free run with an end nearest `p`, turned so that end is its foot ("a") or its head ("b"). */
  const nearest = (p: Pt, end: "a" | "b"): Run | null => {
    let best: { x: Run; d: number } | null = null;
    for (const x of free) {
      const d = Math.min(gap(p, x.a), gap(p, x.b));
      if (d <= TURN && (!best || d < best.d)) best = { x, d };
    }
    if (!best) return null;
    free.delete(best.x);
    return gap(p, best.x.a) <= gap(p, best.x.b) === (end === "a") ? best.x : turned(best.x);
  };
  // from the foot: a run the plan below shows, then each run its head turns into
  for (const start of runs.filter((x) => x.lower)) {
    if (!free.has(start)) continue;
    free.delete(start);
    let cur = start;
    if (!cur.known) {
      // no label: its head is the end another run starts at
      const [atA, atB] = [...free].reduce(([p, q], x) => [Math.min(p, gap(start.a, x.a), gap(start.a, x.b)), Math.min(q, gap(start.b, x.a), gap(start.b, x.b))], [Infinity, Infinity]);
      if (Math.min(atA, atB) > TURN) {
        lost++;
        continue;
      }
      if (atA < atB) cur = turned(start);
    }
    const chain = [cur];
    for (let next = nearest(cur.b, "a"); next; next = nearest(next.b, "a")) chain.push(next);
    build(chain);
  }
  // what the plan above alone shows: from a labelled run, down and up through the turns
  for (const start of runs.filter((x) => x.known)) {
    if (!free.has(start)) continue;
    free.delete(start);
    const chain = [start];
    for (let next = nearest(start.b, "a"); next; next = nearest(next.b, "a")) chain.push(next);
    for (let prev = nearest(start.a, "b"); prev; prev = nearest(prev.a, "b")) chain.unshift(prev);
    build(chain);
  }
  return { flights: out, used, lost: lost + free.size };
}

/** The plan's walls as drawn, in model metres, typed after the nearest measured interior wall. */
function drawnWalls(plan: Plan, k: number, at: (p: Pt) => Pt): { loose: LooseWall; wall: PlanWall }[] {
  const measured = (plan.walls ?? []).filter((w) => w.kind === "interior");
  const typeOf = (x: number, z: number) => {
    let best: PlanWall | undefined;
    let dist = Infinity;
    for (const w of measured) {
      const [x0, z0, x1, z1] = w.line;
      const L = Math.hypot(x1 - x0, z1 - z0) || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (z - z0) * (z1 - z0)) / (L * L)));
      const d = Math.hypot(x - x0 - t * (x1 - x0), z - z0 - t * (z1 - z0));
      if (d < dist) [best, dist] = [w, d];
    }
    return best?.type ?? null;
  };
  return (plan.model_walls ?? []).map(([x0, z0, x1, z1, mm], i) => {
    // the strip's centre line along its long side
    const along = x1 - x0 >= z1 - z0;
    const line: [number, number, number, number] = along ? [x0, (z0 + z1) / 2, x1, (z0 + z1) / 2] : [(x0 + x1) / 2, z0, (x0 + x1) / 2, z1];
    const a = at([line[0], line[1]]);
    const b = at([line[2], line[3]]);
    const wall: PlanWall = {
      id: `${k}-drawn${i}`,
      kind: "interior",
      type: typeOf((x0 + x1) / 2, (z0 + z1) / 2),
      line,
      length_m: Math.hypot(b[0] - a[0], b[1] - a[1]),
      thickness_mm: mm,
    };
    return { loose: { id: wall.id, a, b, t: Math.min(Math.max(mm / 1000, 0.08), 0.4) }, wall };
  });
}

/** The outline is the outside face; inside of a clockwise (on screen) outline is right of travel. */
function inwardOf(a: Pt, b: Pt, cw: boolean): Pt {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [ux, uz] = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  return cw ? [-uz, ux] : [uz, -ux];
}

const wallLen = (w: { a: Pt; b: Pt }) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);

/** A point's distance along a wall from its start (t) and off its line (off), m. */
function along(w: { a: Pt; b: Pt }, [x, z]: Pt): { t: number; off: number } {
  const L = wallLen(w) || 1;
  const [ux, uz] = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L];
  const [dx, dz] = [x - w.a[0], z - w.a[1]];
  return { t: dx * ux + dz * uz, off: Math.abs(dx * uz - dz * ux) };
}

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
export function roofTriangles(poly: Pt[], y0: number, rise: number, form: RoofForm, turn = false): number[] {
  if (form === "flat" || rise <= 0) return parapet(poly, y0);
  const top = roofSurface(poly, y0, rise, form, turn);
  // a solid roof: the underside the build-up's depth lower, closed round the edges
  const under = top.map((v, i) => (i % 3 === 1 ? v - ROOF_T : v));
  return [...top, ...under, ...rimOf(top, ROOF_T)];
}

/** Flat roof: slab top plus a low parapet round the edge. */
function parapet(poly: Pt[], y0: number): number[] {
  const out: number[] = [];
  const n = poly.length;
  const t = 0.15;
  const inner = grow(poly, -t);
  for (let i = 0; i < n; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % n]];
    const [c, d] = [inner[i], inner[(i + 1) % n]];
    const y1 = y0 + SLAB_T + PARAPET_H; // above the roof slab
    // outer face, inner face, cap
    out.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y0, a[1], b[0], y1, b[1], a[0], y1, a[1]);
    out.push(c[0], y0, c[1], d[0], y0, d[1], d[0], y1, d[1], c[0], y0, c[1], d[0], y1, d[1], c[0], y1, c[1]);
    out.push(a[0], y1, a[1], b[0], y1, b[1], d[0], y1, d[1], a[0], y1, a[1], d[0], y1, d[1], c[0], y1, c[1]);
  }
  return out;
}

/**
 * Vertical faces closing a surface mesh round its open edges (edges used
 * by only one triangle), down by `depth`: the fascia and the rakes.
 */
function rimOf(tris: number[], depth: number): number[] {
  const key = (i: number) => `${tris[i].toFixed(3)},${tris[i + 1].toFixed(3)},${tris[i + 2].toFixed(3)}`;
  const count = new Map<string, { n: number; a: number; b: number }>();
  for (let t = 0; t < tris.length; t += 9)
    for (const [i, j] of [[t, t + 3], [t + 3, t + 6], [t + 6, t]]) {
      const [ka, kb] = [key(i), key(j)];
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const e = count.get(k);
      if (e) e.n++;
      else count.set(k, { n: 1, a: i, b: j });
    }
  const out: number[] = [];
  for (const { n, a, b } of count.values()) {
    if (n !== 1) continue;
    const [ax, ay, az, bx, by, bz] = [tris[a], tris[a + 1], tris[a + 2], tris[b], tris[b + 1], tris[b + 2]];
    out.push(ax, ay, az, bx, by, bz, bx, by - depth, bz, ax, ay, az, bx, by - depth, bz, ax, ay - depth, az);
  }
  return out;
}

/** The roof's top surface. */
export function roofSurface(poly: Pt[], y0: number, rise: number, form: RoofForm, turn = false): number[] {
  const k = rise / 12;
  const b = box(poly);
  if (form !== "hip") {
    const alongX = b.x1 - b.x0 >= b.z1 - b.z0 !== turn;
    const [u0, u1, v0, v1] = alongX ? [b.x0, b.x1, b.z0, b.z1] : [b.z0, b.z1, b.x0, b.x1];
    const w = (u: number, yy: number, v: number) => (alongX ? [u, yy, v] : [v, yy, u]);
    const [a, bb, c, d] = [w(u0, y0, v0), w(u1, y0, v0), w(u1, y0, v1), w(u0, y0, v1)];
    if (form === "shed") {
      const H = (v1 - v0) * k;
      const [e, f] = [w(u0, y0 + H, v0), w(u1, y0 + H, v0)];
      return [[d, c, f], [d, f, e]].flat(2);
    }
    const H = ((v1 - v0) / 2) * k;
    const [r1, r2] = [w(u0, y0 + H, (v0 + v1) / 2), w(u1, y0 + H, (v0 + v1) / 2)];
    return [[a, r1, r2], [a, r2, bb], [d, c, r2], [d, r2, r1]].flat(2);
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

/**
 * Wall infill between the wall top and a gable or shed roof, in the wall
 * lines: the triangular gable ends, or for a shed the two sloping side walls
 * and the tall wall on the high side. Without it the roof floats.
 */
export function gableTriangles(
  b: { x0: number; x1: number; z0: number; z1: number },
  wallTop: number,
  k: number,
  form: "gable" | "shed" = "gable",
  turn = false,
): { tris: number[]; area: number } {
  const alongX = b.x1 - b.x0 >= b.z1 - b.z0 !== turn;
  const [u0, u1, v0, v1] = alongX ? [b.x0, b.x1, b.z0, b.z1] : [b.z0, b.z1, b.x0, b.x1];
  const w = (u: number, yy: number, v: number) => (alongX ? [u, yy, v] : [v, yy, u]);
  const tris: number[] = [];
  if (form === "shed") {
    // the roof is high over v0, low over v1 (see roofSurface)
    const H = (v1 - v0) * k;
    for (const u of [u0, u1]) tris.push(...w(u, wallTop, v0), ...w(u, wallTop, v1), ...w(u, wallTop + H, v0));
    const [a, bb, c, d] = [w(u0, wallTop, v0), w(u1, wallTop, v0), w(u1, wallTop + H, v0), w(u0, wallTop + H, v0)];
    tris.push(...a, ...bb, ...c, ...a, ...c, ...d);
    return { tris, area: (v1 - v0) * H + (u1 - u0) * H };
  }
  const H = ((v1 - v0) / 2) * k;
  for (const u of [u0, u1]) tris.push(...w(u, wallTop, v0), ...w(u, wallTop, v1), ...w(u, wallTop + H, (v0 + v1) / 2));
  return { tris, area: (v1 - v0) * H };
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
  if (part.rows) return part.rows;
  return r.boq
    .map((_, i) => i)
    .filter((i) => elementOf(r.boq[i].category).id === part.element && floorOf(r, i) === part.floor);
}

/** Does a part belong to the element the charts point at? With no windows placed, windows and doors light their walls. */
export function partIs(part: Part, element: string, placed = true): boolean {
  if (element === "openings" && !placed) return part.kind === "wall" && part.exterior;
  return part.element === element;
}

