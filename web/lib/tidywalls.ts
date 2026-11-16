// Interior walls for the 3D model, joined up the way a builder would frame
// them. The takeoff measures each interior wall as separate pieces of paired
// face lines: a wall stops where a door breaks it, where another wall
// crosses it, and a little short of the outside wall (the takeoff steps in
// past the outside wall's inner face). Counted for carbon that's right; drawn
// as is in 3D it's a house of loose fins with gaps at every junction.
//
// Here, in metres on the model's plan:
// - pieces in one line with a short break are one wall; a door-sized break
//   becomes a doorway (a hole with the wall carried over it as a header);
// - a wall end close to another wall or to the outside wall runs on to meet it;
// - two wall ends that nearly meet at a corner are joined at the corner;
// - short loose pieces touching nothing (counters, fixtures drawn in the
//   wall pen) are left out.
// Lengths here are for the picture only; the carbon keeps the measured ones.

import type { Pt } from "./model3d";

export interface LooseWall {
  id: string;
  a: Pt;
  b: Pt;
  t: number; // thickness, m
}

export interface TidyWall {
  id: string;
  ids: string[]; // every measured piece in it
  a: Pt;
  b: Pt;
  t: number;
  doors: { u0: number; u1: number }[]; // doorways, metres along from a
}

const IN_LINE = 0.08; // pieces this close across are one wall line, m
const FILL = 0.6; // breaks up to this are line joins, posts, a crossing wall
const DOOR = 1.25; // breaks up to this are doorways (wider: open plan, left open)
const REACH = 0.6; // a wall end runs on this far to meet another wall
const REACH_OUT = 0.8; // and this far to meet the outside wall
const LOOSE = 1.2; // pieces shorter than this touching nothing are dropped

interface Seg {
  h: boolean; // runs along x
  c: number; // centre line (z for horizontal, x for vertical)
  s0: number; // start along the line
  s1: number; // end along the line
  t: number;
  ids: string[];
  doors: [number, number][]; // along the line, absolute
  hit: [boolean, boolean]; // each end meets something
}

const toSeg = (w: LooseWall): Seg | null => {
  const [dx, dz] = [w.b[0] - w.a[0], w.b[1] - w.a[1]];
  const h = Math.abs(dx) >= Math.abs(dz);
  // the takeoff only pairs straight (axis) lines; anything else is drawn as is
  if (Math.min(Math.abs(dx), Math.abs(dz)) > 0.02) return null;
  const [p, q] = h ? [w.a[0], w.b[0]] : [w.a[1], w.b[1]];
  const c = h ? (w.a[1] + w.b[1]) / 2 : (w.a[0] + w.b[0]) / 2;
  return { h, c, s0: Math.min(p, q), s1: Math.max(p, q), t: w.t, ids: [w.id], doors: [], hit: [false, false] };
};

/**
 * Parallel pieces lying on top of each other (a counter run, a hatched wall
 * read as several face pairs): real walls never overlap, so keep the longest
 * and fold the rest into it.
 */
function unstack(segs: Seg[]): Seg[] {
  const kept: Seg[] = [];
  for (const s of [...segs].sort((p, q) => q.s1 - q.s0 - (p.s1 - p.s0))) {
    const L = s.s1 - s.s0;
    const under = kept.find(
      (k) =>
        k.h === s.h &&
        Math.abs(k.c - s.c) < (k.t + s.t) / 2 &&
        Math.min(k.s1, s.s1) - Math.max(k.s0, s.s0) >= 0.5 * L,
    );
    if (under) under.ids.push(...s.ids);
    else kept.push({ ...s, ids: [...s.ids] });
  }
  return kept;
}

/** Pieces in one line with short breaks: one wall, door-sized breaks kept as doorways. */
function joinInLine(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const h of [true, false]) {
    const line = segs.filter((s) => s.h === h).sort((p, q) => p.s0 - q.s0);
    const used = new Set<Seg>();
    for (const s of line) {
      if (used.has(s)) continue;
      used.add(s);
      const cur: Seg = { ...s, ids: [...s.ids], doors: [], hit: [false, false] };
      const parts = [s];
      // later pieces on this centre line, in order along it
      for (const o of line) {
        if (used.has(o) || Math.abs(o.c - s.c) > Math.max(IN_LINE, Math.min(o.t, s.t) / 2)) continue;
        const gap = o.s0 - cur.s1;
        if (gap > DOOR) continue;
        used.add(o);
        parts.push(o);
        if (gap >= FILL) cur.doors.push([cur.s1, o.s0]);
        cur.s1 = Math.max(cur.s1, o.s1);
        cur.t = Math.max(cur.t, o.t);
        cur.ids.push(...o.ids);
      }
      // centre line: the pieces' own, weighted by their drawn length
      const L = parts.reduce((n, o) => n + (o.s1 - o.s0), 0);
      if (L > 0) cur.c = parts.reduce((n, o) => n + o.c * (o.s1 - o.s0), 0) / L;
      out.push(cur);
    }
  }
  return out;
}

/** Where a ray from p along d first crosses the outline, metres (Infinity: never). */
function rayToOutline(p: Pt, d: Pt, poly: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % poly.length]];
    const e: Pt = [b[0] - a[0], b[1] - a[1]];
    const den = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(den) < 1e-9) continue;
    const w: Pt = [a[0] - p[0], a[1] - p[1]];
    const t = (w[0] * e[1] - w[1] * e[0]) / den; // along the ray
    const u = (w[0] * d[1] - w[1] * d[0]) / den; // along the edge
    if (t > -0.05 && u >= -1e-6 && u <= 1 + 1e-6) best = Math.min(best, t);
  }
  return best;
}

/** Run each wall end on to the wall or outside wall it nearly meets. */
function meet(segs: Seg[], outline: Pt[], extT: number) {
  for (const s of segs) {
    for (const end of [0, 1] as const) {
      const at = end ? s.s1 : s.s0;
      const dir = end ? 1 : -1;
      // nearest crossing wall ahead of this end (or already through it)
      let best: { to: number; d: number } | null = null;
      for (const o of segs) {
        if (o === s || o.h === s.h) continue;
        if (s.c < o.s0 - o.t / 2 - 0.05 || s.c > o.s1 + o.t / 2 + 0.05) continue;
        const d = (o.c - at) * dir; // distance ahead to its centre line
        if (d < -o.t / 2 - 0.05 || d > REACH + o.t / 2) continue;
        if (!best || Math.abs(d) < Math.abs(best.d)) best = { to: o.c, d };
      }
      // the outside wall: run into the middle of it
      const p: Pt = s.h ? [at, s.c] : [s.c, at];
      const d: Pt = s.h ? [dir, 0] : [0, dir];
      const out = rayToOutline(p, d, outline);
      const toOut = out - extT / 2;
      if (out <= REACH_OUT + extT && (!best || toOut < best.d)) best = { to: at + dir * toOut, d: toOut };
      if (!best) continue;
      s.hit[end] = true;
      if (best.d > 0) {
        if (end) s.s1 = best.to;
        else s.s0 = best.to;
      }
    }
  }
}

/** Two free ends that nearly meet at a right angle: join them at the corner. */
function corners(segs: Seg[]) {
  for (const s of segs)
    for (const o of segs) {
      if (s === o || s.h || !o.h) continue; // s vertical, o horizontal
      for (const es of [0, 1] as const)
        for (const eo of [0, 1] as const) {
          if (s.hit[es] || o.hit[eo]) continue;
          const sz = es ? s.s1 : s.s0; // vertical: along z
          const ox = eo ? o.s1 : o.s0; // horizontal: along x
          // the corner is where the centre lines cross
          if (Math.abs(ox - s.c) > REACH || Math.abs(sz - o.c) > REACH) continue;
          if (es) s.s1 = Math.max(s.s1, o.c);
          else s.s0 = Math.min(s.s0, o.c);
          if (eo) o.s1 = Math.max(o.s1, s.c);
          else o.s0 = Math.min(o.s0, s.c);
          s.hit[es] = o.hit[eo] = true;
        }
    }
}

export function tidyWalls(walls: LooseWall[], outline: Pt[], extT: number): { walls: TidyWall[]; free: LooseWall[]; dropped: number } {
  const free: LooseWall[] = [];
  const segs: Seg[] = [];
  for (const w of walls) {
    const s = toSeg(w);
    if (s) segs.push(s);
    else free.push(w);
  }
  const joined = joinInLine(unstack(segs));
  meet(joined, outline, extT);
  corners(joined);
  const kept = joined.filter((s) => s.hit[0] || s.hit[1] || s.s1 - s.s0 >= LOOSE);
  const tidy = kept.map((s): TidyWall => {
    const a: Pt = s.h ? [s.s0, s.c] : [s.c, s.s0];
    const b: Pt = s.h ? [s.s1, s.c] : [s.c, s.s1];
    return { id: s.ids[0], ids: s.ids, a, b, t: s.t, doors: s.doors.map(([u0, u1]) => ({ u0: u0 - s.s0, u1: u1 - s.s0 })) };
  });
  return { walls: tidy, free, dropped: joined.length - kept.length };
}
