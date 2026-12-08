"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ELEMENTS, elementColor } from "@/lib/elements";
import { fmt } from "@/lib/format";
import { buildModel, elementKg, type Part, partIs, type Sheet, signedArea } from "@/lib/model3d";
import type { Report } from "@/lib/types";
import { floorName, groupLength, type WallEdits, wallGroups } from "@/lib/walls";
import type { DrawingPick } from "./DrawingPanel";

interface Props {
  report: Report;
  plan: number;
  pick: DrawingPick | null;
  onPick: (plan: number, p: DrawingPick | null) => void;
  lit?: string;
  edits: WallEdits;
  kg: number[];
  element?: string; // element the charts point at (donut slice, picked part)
  floor?: string; // floor the floor bars point at
  onElement: (id: string | null) => void;
}

type Show = "all" | "floor";
type Colour = "look" | "part" | "carbon";

/**
 * Carbon colours: a part's share of the building's carbon, %, in six classes
 * from pale to red (--heat-1..6). The same classes on every building, so two
 * models read alike.
 */
export const SHARE_BREAKS = [0.5, 1, 2, 5, 10];
export const shareClass = (pct: number): number => SHARE_BREAKS.filter((b) => pct >= b).length;

/** Read a colour token from the page so the model uses the report's palette. */
function token(name: string, fallback: string): THREE.Color {
  const v = typeof window === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return new THREE.Color(v || fallback);
}
const cssVar = (v: string) => v.replace(/^var\((--[\w-]+)\)$/, "$1");

const area = (poly: [number, number][]) => Math.abs(signedArea(poly));

/** What a part is called and how much carbon it carries, for the hover card and colours. */
export function describe(R: Report, kg: number[], edits: WallEdits, part: Part, parts: Part[] = []) {
  if (part.kind === "wall") {
    const g = wallGroups(R, part.plan).find((x) => x.key === part.group);
    // a wall the takeoff measured has its (maybe edited) length; one built from the drawing or the outline has its own
    const lengthOf = (x: Extract<Part, { kind: "wall" }>) => {
      const measured = g?.walls.find((y) => y.id === x.id);
      return measured ? (edits[measured.id] ?? measured.length_m) : Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1]);
    };
    const w = g?.walls.find((x) => x.id === part.id);
    const len = lengthOf(part);
    // the group's carbon is shared by length over every wall of the group that stands in the model
    const same = parts.filter((x): x is Extract<Part, { kind: "wall" }> => x.kind === "wall" && x.plan === part.plan && x.group === part.group);
    const total = same.reduce((s, x) => s + lengthOf(x), 0) || (g ? groupLength(g, edits) : 0);
    const share = total > 0 ? len / total : 0;
    const carbon = (g?.rows ?? []).reduce((a, i) => a + kg[i] * share, 0);
    return {
      title: `${part.exterior ? "Outside wall" : "Interior wall"}${(w?.type ?? g?.type) ? ` ${w?.type ?? g?.type}` : ""}, ${part.storey.toLowerCase()} floor`,
      line: `${fmt(len, 2)} m × ${fmt(part.h, 2)} m = ${fmt(len * part.h, 1)} m²${part.holes.length ? `, ${part.holes.length} opening${part.holes.length > 1 ? "s" : ""}` : ""}${edits[part.id] === 0 ? " · removed" : ""}`,
      kg: carbon,
      m2: len * part.h,
    };
  }
  const own = (part.rows ?? []).reduce((s, i) => s + kg[i], 0); // parts that carry their own rows
  if (part.kind === "stair")
    return {
      title: `Stairs up from the ${part.storey.toLowerCase()} floor`,
      line: `${part.risers} risers${part.written ? " as written" : " worked out from the storey height"}, ${fmt(part.rise * 1000)} mm each, ${fmt(part.w, 2)} m wide · drawn only, no carbon row`,
      kg: 0,
      m2: 0,
    };
  if (part.kind === "piles")
    return {
      title: "Screw piles",
      line: `${part.at.length} piles, ${fmt(part.len, 1)} m long${part.assumed ? " (length assumed)" : ""} · their places are not read`,
      kg: own,
      m2: 0,
    };
  if (part.kind === "opening") {
    // its share, by area, of the windows and doors on its floor
    const w = Math.hypot(part.b[0] - part.a[0], part.b[1] - part.a[1]);
    const a = w * part.h;
    if (part.interior) return { title: `Interior door, ${part.storey.toLowerCase()} floor`, line: `${fmt(w, 2)} m × ${fmt(part.h, 2)} m, typical height · drawn only, no carbon row`, kg: 0, m2: a };
    // rows on the opening's own floor are shared on that floor; many takeoffs list windows and doors once
    // for the house, on no floor: that is shared by the openings on floors with no rows of their own
    const openings = parts.filter((x): x is Extract<Part, { kind: "opening" }> => x.kind === "opening" && !x.interior);
    const listed = (floor: string) => elementKg(R, kg, "openings", floor);
    const own = listed(part.floor);
    const onFloor = own || elementKg(R, kg, "openings") - [...new Set(openings.map((x) => x.floor))].reduce((s, f) => s + listed(f), 0);
    const same = openings.filter((x) => (own ? x.floor === part.floor : !listed(x.floor)));
    const all = same.reduce((s, x) => s + Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1]) * x.h, 0);
    const name = part.type === "garage" ? "Garage door" : part.type === "door" ? "Door" : "Window";
    return {
      title: `${name}, ${part.storey.toLowerCase()} floor`,
      line: `${fmt(w, 2)} m × ${fmt(part.h, 2)} m${part.read ? ", size from the plan" : ", typical height"}`,
      kg: all > 0 ? (onFloor * a) / all : 0,
      m2: a,
    };
  }
  if (part.kind === "gable") {
    const ext = parts.filter((x): x is Extract<Part, { kind: "wall" }> => x.kind === "wall" && x.exterior && x.plan === part.plan);
    const wallArea = ext.reduce((s, x) => s + Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1]) * x.h, 0);
    const c = elementKg(R, kg, "walls", part.floor);
    return {
      title: "Walls above the eaves",
      line: `${fmt(part.area, 1)} m² between the wall tops and the roof`,
      kg: wallArea + part.area > 0 ? (c * part.area) / (wallArea + part.area) : 0,
      m2: part.area,
    };
  }
  const c = part.rows ? own : elementKg(R, kg, part.element, part.floor);
  const a = area(part.poly) - (part.kind === "slab" && part.hole ? area(part.hole) : 0);
  if (part.kind === "slab") {
    const ground = part.element === "foundations";
    const beam = !!part.hole;
    return {
      title: beam ? "Grade beam" : !ground ? `${part.storey} floor structure` : part.read ? "Ground slab" : "Foundation and ground slab",
      // the beam is drawn from under the slab down; its depth as read runs from the floor (y = 0)
      line: `${fmt(a, 1)} m² ${beam ? "on plan" : ground ? "footprint" : "floor"}${part.read ? `, ${fmt((beam ? -part.y0 : part.t) * 1000)} mm deep` : ""}`,
      kg: c,
      m2: a,
    };
  }
  return {
    title: "Roof",
    line: `${R.roof?.slope && part.form !== "flat" ? `${part.form}, ${R.roof.slope.split(" ")[0]}` : "flat"} · ${fmt(a, 1)} m² on plan`,
    kg: c,
    m2: a,
  };
}

/** What the drawings call the cladding and roofing, for the model's colours. */
export type WallPattern = "ribs" | "lap" | "brick" | "stone" | "stucco";
export type RoofPattern = "shingle" | "metal" | "plain";

export function finishes(R: Report): { cladding: string; roofing: string; wall: WallPattern; roof: RoofPattern } {
  const text = (cat: string) =>
    R.boq
      .filter((r) => r.category === cat)
      .map((r) => `${r.item} ${r.material}`)
      .join(" ")
      .toLowerCase();
  const w = text("Exterior walls");
  const r = text("Roof");
  const [cladding, wall]: [string, WallPattern] = /brick/.test(w)
    ? ["#9b5b45", "brick"]
    : /metal siding|steel siding|steel_cladding|metal_cladding/.test(w)
      ? ["#7d8489", "ribs"]
      : /stone/.test(w)
        ? ["#a8a193", "stone"]
        : /cedar|wood siding|wood_siding/.test(w)
          ? ["#a47b55", "lap"]
          : /vinyl/.test(w)
            ? ["#ecebe5", "lap"]
            : /stucco/.test(w)
              ? ["#e3ddd0", "stucco"]
              : ["#dcd8ce", "lap"]; // fibre cement and the rest: light painted lap siding
  const [roofing, roof]: [string, RoofPattern] = /shingle|asphalt/.test(r)
    ? ["#4d5055", "shingle"]
    : /membrane|epdm|tpo|bitumen|torch/.test(r)
      ? ["#8e9093", "plain"]
      : /steel|metal/.test(r)
        ? ["#41474d", "metal"]
        : ["#55585d", "shingle"];
  return { cladding, roofing, wall, roof };
}

/**
 * Surface textures drawn on a canvas, light grey so the part's colour still
 * shows through (and still fades when something else is picked). Each tile
 * is `m` metres square; the meshes carry their own UVs in metres.
 */
const TEX_PX = 512;
function patternTexture(kind: WallPattern | RoofPattern): THREE.Texture | null {
  if (kind === "plain" || kind === "stucco" || typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = TEX_PX;
  const g = c.getContext("2d");
  if (!g) return null;
  const tile = kind === "ribs" ? 1.2 : kind === "metal" ? 0.9 : 1;
  const px = TEX_PX / tile; // pixels per metre
  const fill = (v: number) => `rgb(${v},${v},${v})`;
  g.fillStyle = fill(245);
  g.fillRect(0, 0, TEX_PX, TEX_PX);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  if (kind === "ribs" || kind === "metal") {
    // standing ribs: a dark edge and a light edge every 0.3 m
    for (let x = 0; x < tile; x += 0.3) {
      g.fillStyle = fill(200);
      g.fillRect(x * px, 0, 0.012 * px, TEX_PX);
      g.fillStyle = fill(255);
      g.fillRect((x + 0.014) * px, 0, 0.02 * px, TEX_PX);
      g.fillStyle = fill(232);
      g.fillRect((x + 0.15) * px, 0, 0.004 * px, TEX_PX);
    }
  } else if (kind === "lap") {
    // lap boards 0.2 m: a shadow line under each board's lower edge
    for (let y = 0; y < tile; y += 0.2) {
      const grd = g.createLinearGradient(0, y * px, 0, (y + 0.2) * px);
      grd.addColorStop(0, fill(222));
      grd.addColorStop(0.08, fill(250));
      grd.addColorStop(1, fill(238));
      g.fillStyle = grd;
      g.fillRect(0, y * px, TEX_PX, 0.2 * px);
    }
  } else if (kind === "brick") {
    const [bw, bh, j] = [0.2, 0.0667, 0.01];
    g.fillStyle = fill(225);
    g.fillRect(0, 0, TEX_PX, TEX_PX);
    for (let row = 0, y = 0; y < tile - 1e-6; row++, y += bh)
      for (let x = row % 2 ? -bw / 2 : 0; x < tile; x += bw) {
        g.fillStyle = fill(205 + Math.round(rnd() * 50));
        g.fillRect(x * px, y * px, (bw - j) * px, (bh - j) * px);
      }
  } else if (kind === "stone") {
    g.fillStyle = fill(200);
    g.fillRect(0, 0, TEX_PX, TEX_PX);
    for (let y = 0; y < tile - 1e-6; y += 0.125) {
      let x = -rnd() * 0.2;
      while (x < tile) {
        const w = 0.15 + rnd() * 0.25;
        g.fillStyle = fill(215 + Math.round(rnd() * 40));
        g.fillRect(x * px, y * px, (w - 0.015) * px, (0.11 + rnd() * 0.01) * px);
        x += w;
      }
    }
  } else if (kind === "shingle") {
    // rows of tabs, 0.14 m exposure, staggered, a little colour variation
    for (let row = 0, y = 0; y < tile - 1e-6; row++, y += 0.125)
      for (let x = row % 2 ? -0.125 : 0; x < tile; x += 0.25) {
        g.fillStyle = fill(215 + Math.round(rnd() * 40));
        g.fillRect(x * px, y * px, 0.25 * px - 2, 0.125 * px);
        g.fillStyle = fill(175);
        g.fillRect(x * px, (y + 0.125) * px - 3, 0.25 * px, 3);
      }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / tile, 1 / tile);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * UVs in metres for a triangle mesh: walls run along their face with v up;
 * a sloped roof face runs along its eave with v down the slope; flat faces
 * take plan x and z.
 */
function planarUV(g: THREE.BufferGeometry): void {
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i + 2 < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    n.subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize();
    const hl = Math.hypot(n.x, n.z);
    for (const [k, p] of [a, b, c].entries()) {
      let u: number, v: number;
      if (hl < 0.1) [u, v] = [p.x, p.z];
      else {
        const [hx, hz] = [n.x / hl, n.z / hl];
        u = -p.x * hz + p.z * hx;
        v = Math.abs(n.y) < 0.1 ? p.y : -(p.x * hx + p.z * hz) / Math.max(Math.abs(n.y), 0.2);
      }
      uv[(i + k) * 2] = u;
      uv[(i + k) * 2 + 1] = v;
    }
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

/**
 * A matrix for a wall's own frame: x along it, y up, z through it (inwards),
 * kept right-handed (so faces and shadows light properly): when the wall
 * runs the other way round, it is laid out from its far end. `flip` says so,
 * and positions along the wall then count from that end.
 */
function wallFrame(a: [number, number], b: [number, number], inward: [number, number], y0: number, t: number): { m: THREE.Matrix4; flip: boolean } {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let X = new THREE.Vector3((b[0] - a[0]) / len, 0, (b[1] - a[1]) / len);
  const Y = new THREE.Vector3(0, 1, 0);
  const centred = !inward[0] && !inward[1]; // interior walls sit on their line
  const Z = centred ? new THREE.Vector3().crossVectors(X, Y) : new THREE.Vector3(inward[0], 0, inward[1]);
  const flip = new THREE.Vector3().crossVectors(X, Y).dot(Z) < 0;
  const start = flip ? b : a;
  if (flip) X = X.negate();
  const m = new THREE.Matrix4().makeBasis(X, Y, Z);
  const o = centred ? Z.clone().multiplyScalar(-t / 2) : new THREE.Vector3();
  m.setPosition(start[0] + o.x, y0, start[1] + o.z);
  return { m, flip };
}

function wallMesh(p: Extract<Part, { kind: "wall" }>): THREE.BufferGeometry {
  const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
  // the wall's face with its windows and doors cut out, given its thickness
  const { m, flip } = wallFrame(p.a, p.b, p.inward, p.y0, p.t);
  const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(len, 0), new THREE.Vector2(len, p.h), new THREE.Vector2(0, p.h)]);
  for (const h of p.holes) {
    const [u0, u1] = flip ? [len - h.u1, len - h.u0] : [h.u0, h.u1];
    shape.holes.push(new THREE.Path([new THREE.Vector2(u0, h.v0), new THREE.Vector2(u0, h.v1), new THREE.Vector2(u1, h.v1), new THREE.Vector2(u1, h.v0)]));
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth: p.t, bevelEnabled: false });
  g.applyMatrix4(m);
  return g;
}

/** A window (frame and glass), door or garage door set in its wall opening. */
function openingMeshes(p: Extract<Part, { kind: "opening" }>, look: Record<string, THREE.Material>): THREE.Mesh[] {
  const w = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
  const frame = wallFrame(p.a, p.b, p.inward, p.y0, p.t).m; // an opening is the same both ways
  const out: THREE.Mesh[] = [];
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, role: string) => {
    geo.applyMatrix4(frame);
    const m = new THREE.Mesh(geo, mat.clone()); // own material: it fades with its opening
    m.userData = { id: p.id, role };
    out.push(m);
  };
  const ft = 0.06; // frame width
  const set = p.interior ? Math.max((p.t - 0.08) / 2, 0) : 0.06; // how far in from the outside face; inside doors sit mid-wall
  // frame: the opening's outline with its middle taken out
  const outer = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(w, 0), new THREE.Vector2(w, p.h), new THREE.Vector2(0, p.h)]);
  const inner = p.type === "window" ? [ft, ft, w - ft, p.h - ft] : [ft, 0, w - ft, p.h - ft];
  outer.holes.push(new THREE.Path([new THREE.Vector2(inner[0], inner[1]), new THREE.Vector2(inner[0], inner[3]), new THREE.Vector2(inner[2], inner[3]), new THREE.Vector2(inner[2], inner[1])]));
  const fg = new THREE.ExtrudeGeometry(outer, { depth: 0.08, bevelEnabled: false });
  fg.translate(0, 0, set);
  add(fg, look.trim, "trim");
  const [iw, ih] = [inner[2] - inner[0], inner[3] - inner[1]];
  if (p.type === "window") {
    const glass = new THREE.BoxGeometry(iw, ih, 0.01);
    glass.translate(inner[0] + iw / 2, inner[1] + ih / 2, set + 0.04);
    add(glass, look.glass, "glass");
    // a mullion across the middle of tall windows
    if (ih > 0.9) {
      const bar = new THREE.BoxGeometry(iw, 0.04, 0.05);
      bar.translate(inner[0] + iw / 2, inner[1] + ih * 0.55, set + 0.04);
      add(bar, look.trim, "trim");
    }
    // sill
    const sill = new THREE.BoxGeometry(w + 0.08, 0.04, 0.12);
    sill.translate(w / 2, -0.02, 0.0);
    add(sill, look.trim, "trim");
  } else {
    const panel = new THREE.BoxGeometry(iw, ih, 0.045);
    panel.translate(inner[0] + iw / 2, inner[1] + ih / 2, set + 0.05);
    add(panel, p.type === "garage" ? look.garage : look.door, "panel");
    if (p.type === "garage")
      for (let k = 1; k < 4; k++) {
        const line = new THREE.BoxGeometry(iw, 0.025, 0.05);
        line.translate(inner[0] + iw / 2, inner[1] + (ih * k) / 4, set + 0.03);
        add(line, look.groove, "trim");
      }
  }
  return out;
}

function trisMesh(tris: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(tris, 3));
  g.computeVertexNormals();
  planarUV(g);
  return g;
}

/** The plan image on a floor's top face, clipped to the floor outline. */
function sheetMesh(sheet: Sheet, poly: [number, number][], y: number, loaded: () => void): THREE.Mesh {
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2); // shape y = -z: lies flat, x and z as on the plan
  g.translate(0, y + 0.004, 0);
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[2 * i] = (pos.getX(i) - sheet.x0) / sheet.w;
    uv[2 * i + 1] = 1 - (pos.getZ(i) - sheet.z0) / sheet.h;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  const tex = new THREE.TextureLoader().load(sheet.image, loaded);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const m = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity: 0.92, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 }),
  );
  m.raycast = () => {}; // clicks go to the floor itself
  m.receiveShadow = true;
  m.userData = { role: "sheet" };
  return m;
}

function slabMesh(poly: [number, number][], y0: number, t: number, hole?: [number, number][]): THREE.BufferGeometry {
  // shape y = -z, extruded along +z, then turned so the extrusion points up
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  if (hole) shape.holes.push(new THREE.Path(hole.map(([x, z]) => new THREE.Vector2(x, -z))));
  const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return g;
}

/** One geometry from many; the pieces are freed. */
function merged(pieces: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(pieces) ?? new THREE.BufferGeometry();
  for (const x of pieces) x.dispose();
  return g;
}

/** A flight of stairs: one block per step, a riser high, from tread line to tread line. */
function stairMesh(p: Extract<Part, { kind: "stair" }>): THREE.BufferGeometry {
  return merged(
    p.steps.map((s) => {
      const going = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
      const g = new THREE.BoxGeometry(going, p.rise, p.w);
      g.rotateY(-Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]));
      g.translate((s.a[0] + s.b[0]) / 2, s.y - p.rise / 2, (s.a[1] + s.b[1]) / 2);
      return g;
    }),
  );
}

/** Screw pile shafts hanging from the underside of the foundation. */
function pilesMesh(p: Extract<Part, { kind: "piles" }>): THREE.BufferGeometry {
  return merged(
    p.at.map(([x, z]) => {
      const g = new THREE.CylinderGeometry(p.r, p.r, p.len, 12);
      g.translate(x, p.y0 - p.len / 2, z);
      return g;
    }),
  );
}

function roofMesh(p: Extract<Part, { kind: "roof" }>): THREE.BufferGeometry {
  if (p.form !== "flat") return trisMesh(p.tris);
  // flat: the roof slab, with the parapet round it
  const slab = slabMesh(p.poly, p.y0, 0.25).toNonIndexed();
  const par = p.tris;
  const pos = new Float32Array(slab.attributes.position.array.length + par.length);
  pos.set(slab.attributes.position.array as Float32Array, 0);
  pos.set(par, slab.attributes.position.array.length);
  return trisMesh([...pos]);
}

/** Frees the GPU memory of everything under `root`: geometries, materials and the pictures on them. */
function free(root: THREE.Object3D) {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.LineSegments)) return;
    o.geometry.dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      (m as THREE.MeshStandardMaterial).map?.dispose(); // a shared pattern is uploaded again if still in use
      m.dispose();
    }
  });
}

/** 3D model of the measured building: drag to turn, wheel to zoom, click a part to pick it. */
export function Model3D(p: Props) {
  const R = p.report;
  const model = useMemo(() => buildModel(R), [R]);
  const finish = useMemo(() => finishes(R), [R]);
  const textures = useMemo(() => ({ wall: patternTexture(finish.wall), roof: patternTexture(finish.roof) }), [finish]);
  const [show, setShow] = useState<Show>("all");
  const [colour, setColour] = useState<Colour>("look");
  const [hover, setHover] = useState<{ part: Part; x: number; y: number } | null>(null);
  const [rowHover, setRowHover] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const [large, setLarge] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const largeButton = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // large view: the page behind stays put, the keys go to the model, and closing returns to the button
  useEffect(() => {
    if (!large) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    box.current?.focus();
    const button = largeButton.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLarge(false);
    };
    document.addEventListener("keydown", onKey); // Escape closes it wherever the focus is
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = before;
      button?.focus();
    };
  }, [large]);
  /** Tab stays inside the large view. */
  const largeKeys = (e: React.KeyboardEvent) => {
    if (!large || e.key !== "Tab" || !frame.current) return;
    const stops = [...frame.current.querySelectorAll<HTMLElement>("button, [tabindex='0']")].filter((x) => x.offsetParent !== null);
    const [first, last] = [stops[0], stops[stops.length - 1]];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  const three = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    sun: THREE.DirectionalLight;
    group: THREE.Group;
    ground: THREE.Mesh;
    grid: THREE.GridHelper | null;
    meshes: Map<string, { mesh: THREE.Mesh; part: Part; extra: THREE.Mesh[] }>;
    look: Record<string, THREE.MeshStandardMaterial>;
    dirty: boolean; // something changed: draw the next frame
    home: { position: THREE.Vector3; target: THREE.Vector3 } | null; // the opening view, for Reset view
  } | null>(null);

  const storeyOrder = useMemo(() => {
    const seen: string[] = [];
    for (const part of model.parts) if ("storey" in part && !seen.includes(part.storey)) seen.push(part.storey);
    return seen;
  }, [model]);
  const current = R.plans[p.plan] ? floorName(R.plans[p.plan]) : "";
  const visible = (part: Part) => {
    if (show === "all") return true;
    if (part.kind === "roof" || part.kind === "gable") return false;
    return storeyOrder.indexOf(part.storey) <= storeyOrder.indexOf(current);
  };

  const info = useMemo(
    () => new Map(model.parts.map((part) => [part.id, describe(R, p.kg, p.edits, part, model.parts)])),
    [model, R, p.kg, p.edits],
  );
  // carbon of each building element, for the parts table
  const total = p.kg.reduce((a, b) => a + b, 0);
  // each part's share of the building's carbon, %: what the carbon colours and the hover card show
  const pct = (kg: number) => (total > 0 ? (100 * kg) / total : 0);
  const uncounted = [...info.values()].some((d) => d.kg <= 0);
  const elements = ELEMENTS.map((e) => ({ ...e, kg: elementKg(R, p.kg, e.id) })).filter((e) => e.kg > 0);
  const element = rowHover ?? p.element;
  const hoverId = hover?.part.id;

  // set up the renderer once
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = token("--plan-paper", "#ffffff");
    scene.add(new THREE.HemisphereLight(0xffffff, 0xd6d4ca, 2.0));
    const sun = new THREE.DirectionalLight(0xfff6ea, 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.04;
    scene.add(sun, sun.target);
    const camera = new THREE.PerspectiveCamera(32, el.clientWidth / el.clientHeight, 0.1, 2000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 - 0.03; // stay above the ground
    const group = new THREE.Group();
    scene.add(group);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshStandardMaterial({ color: "#e7e8e1", roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.raycast = () => {};
    scene.add(ground);
    const mat = (color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, side: THREE.DoubleSide, transparent: true, ...extra });
    const look = {
      trim: mat("#f3f2ee"),
      glass: mat("#5f7a8a", { roughness: 0.15, metalness: 0.2, opacity: 0.9 }),
      door: mat("#4b3a2f"),
      garage: mat("#ecebe6"),
      groove: mat("#c9c8c2"),
    };
    const state = { renderer, scene, camera, controls, sun, group, ground, grid: null, meshes: new Map(), look, dirty: true, home: null };
    three.current = state;
    let raf = 0;
    // a still model costs nothing: draw only while it turns or after something changed
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (!controls.update() && !state.dirty) return;
      state.dirty = false;
      renderer.render(scene, camera);
    };
    loop();
    const ro = new ResizeObserver(() => {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // the window may have moved to another screen
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      state.dirty = true;
    });
    ro.observe(el);
    // three.js rebuilds a lost graphics context itself; a still model then needs one fresh frame
    const restored = () => (state.dirty = true);
    renderer.domElement.addEventListener("webglcontextrestored", restored);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("webglcontextrestored", restored);
      controls.dispose();
      free(scene);
      for (const m of Object.values(look)) m.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      three.current = null;
    };
  }, []);

  // build the meshes when the model changes
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    free(t.group);
    t.group.clear();
    t.meshes.clear();
    const ink = token("--ink", "#111111");
    for (const part of model.parts) {
      const geo =
        part.kind === "wall"
          ? wallMesh(part)
          : part.kind === "slab"
            ? slabMesh(part.poly, part.y0, part.t, part.hole)
            : part.kind === "roof"
              ? roofMesh(part)
              : part.kind === "gable"
                ? trisMesh(part.tris)
                : part.kind === "stair"
                  ? stairMesh(part)
                  : part.kind === "piles"
                    ? pilesMesh(part)
                    : null;
      let mesh: THREE.Mesh;
      let extra: THREE.Mesh[] = [];
      if (geo) {
        mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, transparent: true, roughness: 0.85 }));
        // outline the hard edges; the roof surface mesh only at its hips, ridges and valleys
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geo, part.kind === "roof" ? 8 : 20),
          new THREE.LineBasicMaterial({ color: ink, transparent: true, opacity: 0.5 }),
        );
        edges.raycast = () => {}; // clicks go to the faces
        edges.userData = { role: "edges" };
        mesh.add(edges);
      } else {
        // windows and doors: the frame is the clickable part; glass and panels come along
        const all = openingMeshes(part as Extract<Part, { kind: "opening" }>, t.look);
        mesh = all[0];
        extra = all.slice(1);
        for (const x of extra) t.group.add(x);
      }
      // the floor plan drawing on its floor, inside the outline: walls stand on their own lines
      const sheet = part.kind === "slab" && !part.hole ? model.sheets.find((x) => x.slab === part.id) : undefined;
      if (sheet && part.kind === "slab") mesh.add(sheetMesh(sheet, part.poly, part.y0 + part.t, () => (t.dirty = true)));
      mesh.name = info.get(part.id)?.title ?? part.id;
      mesh.userData = { ...mesh.userData, id: part.id };
      for (const m of [mesh, ...extra]) {
        m.castShadow = part.kind !== "slab" || part.element === "foundations";
        m.receiveShadow = true;
      }
      t.group.add(mesh);
      t.meshes.set(part.id, { mesh, part, extra });
    }
    const [sx, , sz] = model.size;
    const span = Math.max(sx, sz, 8);
    t.ground.scale.setScalar(span * 20);
    // the ground fades into the page, so there's no hard horizon
    t.scene.fog = new THREE.Fog(token("--plan-paper", "#ffffff"), span * 3.5, span * 9);
    t.ground.position.y = -0.12; // a little foundation shows above the ground
    const size = Math.ceil(span * 1.4);
    if (t.grid) {
      t.scene.remove(t.grid);
      t.grid.geometry.dispose();
      (t.grid.material as THREE.Material).dispose();
    }
    t.grid = new THREE.GridHelper(size, Math.round(size / 2), token("--rule", "#dadad6"), token("--rule", "#dadad6")); // 2 m squares
    t.grid.position.y = -0.11;
    t.grid.raycast = () => {};
    t.scene.add(t.grid);
    // shadows sized to the house
    const height = model.size[1];

    const c = t.sun.shadow.camera;
    [c.left, c.right, c.top, c.bottom] = [-span, span, span, -span];
    c.near = 0.1;
    c.far = span * 5;
    c.updateProjectionMatrix();
    // camera: from the front-left, a person's view a little above the eaves
    t.controls.target.set(0, height / 2.6, 0);
    // facing the side with the most windows and doors (the front door counts double, a garage door half: garages face the lane), turned 35° off it
    let [fx, fz] = [0, 0];
    for (const part of model.parts) {
      if (part.kind !== "opening") continue;
      const w = Math.hypot(part.b[0] - part.a[0], part.b[1] - part.a[1]) * (part.type === "door" ? 2 : part.type === "garage" ? 0.5 : 1);
      fx -= part.inward[0] * w;
      fz -= part.inward[1] * w;
    }
    const fl = Math.hypot(fx, fz);
    const [dx, dz] = fl > 0.5 ? [fx / fl, fz / fl] : [-0.6, 0.8];
    const turn = fl > 0.5 ? (35 * Math.PI) / 180 : 0;
    const [cx, cz] = [dx * Math.cos(turn) - dz * Math.sin(turn), dx * Math.sin(turn) + dz * Math.cos(turn)];
    t.camera.position.set(cx * span * 2.18, height * 0.8 + span * 0.45, cz * span * 2.18);
    // sun from over the viewer's shoulder, so the front is lit and shadows fall to the side
    const sa = -1.0;
    t.sun.position.set((cx * Math.cos(sa) - cz * Math.sin(sa)) * span * 1.4, span * 1.4, (cx * Math.sin(sa) + cz * Math.cos(sa)) * span * 1.4);
    t.camera.near = span / 200;
    t.camera.far = span * 40;
    t.camera.updateProjectionMatrix();
    // zoom stays between standing at a wall and seeing the whole lot
    t.controls.minDistance = span * 0.25;
    t.controls.maxDistance = span * 7;
    t.controls.update();
    t.home = { position: t.camera.position.clone(), target: t.controls.target.clone() };
    t.dirty = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- names only; colours update below
  }, [model]);

  // colours, picks, chart links, hover and what's shown
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const col = {
      exterior: token("--el-3", "#D9662B"),
      interior: token("--mat-4", "#3567C2"),
      foundations: token("--neutral", "#BDBDB8"),
      floors: token("--rule", "#DADAD6"),
      roof: token("--ink-3", "#7A7A7A"),
      accent: token("--accent", "#C8461C"),
      removed: token("--rule", "#DADAD6"),
      paper: token("--paper", "#FFFFFF"),
    };
    const real = {
      cladding: new THREE.Color(finish.cladding),
      roofing: new THREE.Color(finish.roofing),
      concrete: new THREE.Color("#b8b5ad"),
      interior: new THREE.Color("#efece5"),
      floor: new THREE.Color(finish.cladding),
      trim: new THREE.Color("#f3f2ee"),
    };
    const lookMode = colour === "look";
    if (t.grid) t.grid.visible = !lookMode;
    t.ground.visible = lookMode;
    const ramp = Array.from({ length: SHARE_BREAKS.length + 1 }, (_, i) => token(`--heat-${i + 1}`, "#cccccc"));
    const none = token("--heat-0", "#eeeeee"); // parts with no carbon row
    const wood = token("--m3d-wood", "#c8b08a");
    const elCol = new Map(ELEMENTS.map((e) => [e.id, token(cssVar(elementColor(e)), "#cccccc")]));
    const placed = model.parts.some((x) => x.kind === "opening" && !x.interior);
    for (const { mesh, part, extra } of t.meshes.values()) {
      // in the real look the ground covers the grade beam and the piles: hidden, so the pointer does not find them through it
      const buried = lookMode && (part.kind === "piles" || (part.kind === "slab" && !!part.hole));
      const vis = visible(part) && !buried;
      mesh.visible = vis;
      for (const x of extra) x.visible = vis;
      const d = info.get(part.id)!;
      let c: THREE.Color;
      if (colour === "carbon") {
        c = d.kg > 0 ? ramp[shareClass(pct(d.kg))] : none;
      } else if (part.kind === "stair") c = wood;
      else if (lookMode) {
        if (part.kind === "wall") c = part.exterior ? real.cladding : real.interior;
        else if (part.kind === "gable") c = real.cladding;
        else if (part.kind === "slab") c = part.element === "foundations" ? real.concrete : real.floor;
        else if (part.kind === "piles") c = real.concrete;
        else if (part.kind === "roof") c = real.roofing;
        else c = real.trim;
      } else if (part.kind === "wall" || part.kind === "gable") c = part.kind === "gable" || part.exterior ? col.exterior : col.interior;
      else if (part.kind === "slab" || part.kind === "piles") c = part.element === "foundations" ? col.foundations : col.floors;
      else if (part.kind === "opening") c = part.interior ? col.interior : elCol.get("openings")!;
      else c = col.roof;
      const isWall = part.kind === "wall";
      const picked = p.pick?.part
        ? p.pick.part === part.id
        : isWall && (p.pick?.wall ? p.pick.wall === part.id : !!p.pick?.group && p.pick.group === part.group);
      // the charts point at an element or a floor: those parts take the chart's colour
      const charted = (!element || partIs(part, element, placed)) && (!p.floor || part.floor === p.floor);
      const pointing = !p.pick && (element || p.floor);
      if (pointing && charted && element && colour !== "carbon") c = elCol.get(element === "openings" && part.kind !== "opening" ? "walls" : part.element) ?? c;
      const lit = (isWall && p.lit === part.group) || hoverId === part.id;
      const removed = isWall && p.edits[part.id] === 0;
      const base = removed ? col.removed : picked ? col.accent : c;
      // everything not picked or charted fades, so the pick stands out
      const fade = p.pick ? !picked : pointing ? !charted : false;
      const m = mesh.material as THREE.MeshStandardMaterial;
      // siding and shingles drawn on in the real look
      const map = !lookMode
        ? null
        : (part.kind === "wall" && part.exterior) || part.kind === "gable"
          ? textures.wall
          : part.kind === "roof" && part.form !== "flat"
            ? textures.roof
            : null;
      if (m.map !== map) {
        m.map = map;
        m.needsUpdate = true;
      }
      m.color.copy(fade ? base.clone().lerp(col.paper, 0.65) : base);
      m.emissive.set(lit && !picked ? 0x222222 : 0x000000);
      // the roof goes see-through when something under it is picked or charted
      const under = (p.pick && !picked) || (pointing && !charted);
      m.opacity = removed ? 0.3 : (part.kind === "roof" || part.kind === "gable") && under ? 0.2 : 1;
      m.depthWrite = m.opacity === 1;
      // glass, panels and frames follow the look; they fade with their part
      for (const x of extra) {
        const xm = x.material as THREE.MeshStandardMaterial;
        xm.opacity = fade ? 0.35 : x.userData.role === "glass" ? 0.9 : 1;
        // in the carbon colours a window or door is one colour all over
        const kept = t.look[x.userData.role === "glass" ? "glass" : x.userData.role === "panel" ? (part.kind === "opening" && part.type === "garage" ? "garage" : "door") : "trim"];
        xm.color.copy(colour === "carbon" ? base : kept.color);
      }
      // outlines: soft in the real look, drawn in the diagrams
      for (const ch of mesh.children) {
        if (ch instanceof THREE.LineSegments) (ch.material as THREE.LineBasicMaterial).opacity = lookMode ? 0.12 : 0.5;
        else if (ch.userData.role === "sheet") ((ch as THREE.Mesh).material as THREE.MeshStandardMaterial).opacity = fade ? 0.3 : 0.92;
      }
    }
    t.dirty = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- visible() reads show/current
  }, [model, info, total, colour, show, current, p.pick, p.lit, p.edits, hoverId, element, p.floor, finish, textures]);

  // the siding and roofing patterns live as long as the finish they were drawn for
  useEffect(
    () => () => {
      textures.wall?.dispose();
      textures.roof?.dispose();
    },
    [textures],
  );

  /** Turn (radians), tilt (radians) or zoom (factor) the view by hand: the keyboard's way to do what dragging does. */
  const nudge = (turn: number, tilt: number, zoom: number) => {
    const t = three.current;
    if (!t) return;
    const s = new THREE.Spherical().setFromVector3(t.camera.position.clone().sub(t.controls.target));
    s.theta += turn;
    s.phi = Math.min(Math.max(s.phi + tilt, 0.05), t.controls.maxPolarAngle);
    s.radius = Math.min(Math.max(s.radius * zoom, t.controls.minDistance), t.controls.maxDistance);
    t.camera.position.copy(t.controls.target).add(new THREE.Vector3().setFromSpherical(s));
    t.dirty = true;
  };
  const resetView = () => {
    const t = three.current;
    if (!t?.home) return;
    t.camera.position.copy(t.home.position);
    t.controls.target.copy(t.home.target);
    t.dirty = true;
  };
  const KEYS: Record<string, () => void> = {
    ArrowLeft: () => nudge(-0.15, 0, 1),
    ArrowRight: () => nudge(0.15, 0, 1),
    ArrowUp: () => nudge(0, -0.1, 1),
    ArrowDown: () => nudge(0, 0.1, 1),
    "+": () => nudge(0, 0, 0.85),
    "=": () => nudge(0, 0, 0.85),
    "-": () => nudge(0, 0, 1 / 0.85),
    "0": resetView,
  };

  const hit = (e: React.PointerEvent): Part | null => {
    const t = three.current;
    if (!t) return null;
    const r = t.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, t.camera);
    // a see-through roof lets clicks through to the parts under it
    const meshes = [...t.meshes.values()]
      .filter((x) => x.mesh.visible && !((x.part.kind === "roof" || x.part.kind === "gable") && (x.mesh.material as THREE.Material).opacity < 1))
      .flatMap((x) => [x.mesh, ...x.extra]);
    const h = ray.intersectObjects(meshes, false)[0];
    return h ? (t.meshes.get(h.object.userData.id)?.part ?? null) : null;
  };

  const down = useRef<{ x: number; y: number } | null>(null);

  const choose = (part: Part | null) => {
    if (!part) {
      p.onPick(p.plan, null);
      p.onElement(null);
      return;
    }
    if (part.kind === "wall") {
      const again = p.pick?.wall === part.id;
      p.onPick(part.plan, again ? null : { group: part.group, wall: part.id });
      p.onElement(again ? null : part.element);
    } else {
      const again = p.pick?.part === part.id;
      p.onPick(part.plan, again ? null : { part: part.id });
      // a part drawn with no carbon row (stairs, an interior door) has nothing to show in the charts
      p.onElement(again || part.rows?.length === 0 ? null : part.element);
    }
  };

  const download = () => {
    const t = three.current;
    if (!t) return;
    new GLTFExporter().parse(
      t.group,
      (out) => {
        const blob = new Blob([out as ArrayBuffer], { type: "model/gltf-binary" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${R.name}-model.glb`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      },
      () => setExportFailed(true),
      { binary: true, onlyVisible: true },
    );
  };

  const pickElement = (id: string) => {
    p.onPick(p.plan, null);
    p.onElement(p.element === id ? null : id);
  };
  const d = hover ? info.get(hover.part.id) : undefined;

  if (failed) return <p className="muted small">This browser can&apos;t draw the 3D model (WebGL is off).</p>;

  return (
    <div
      ref={frame}
      className={large ? "m3d m3d-large" : "m3d"}
      {...(large ? { role: "dialog", "aria-modal": true, "aria-label": "3D model, large view" } : {})}
      onKeyDown={largeKeys}
    >
      <div className="m3d-bar small">
        <span className="seg" role="group" aria-label="Show">
          <button aria-pressed={show === "all"} onClick={() => setShow("all")}>
            Whole building
          </button>
          <button aria-pressed={show === "floor"} onClick={() => setShow("floor")}>
            Up to {current.toLowerCase()} floor
          </button>
        </span>
        <span className="seg" role="group" aria-label="Colour by">
          <button aria-pressed={colour === "look"} onClick={() => setColour("look")}>
            Real look
          </button>
          <button aria-pressed={colour === "part"} onClick={() => setColour("part")}>
            Parts
          </button>
          <button aria-pressed={colour === "carbon"} onClick={() => setColour("carbon")}>
            Carbon share
          </button>
        </span>
        <button ref={largeButton} className="btn quiet m3d-size" onClick={() => setLarge(!large)}>
          {large ? "Close" : "Large view"}
        </button>
      </div>
      <div
        ref={box}
        className="m3d-stage"
        tabIndex={0}
        role="application"
        aria-label="3D model of the building. Arrow keys turn and tilt it, plus and minus zoom, 0 resets the view. The table below lists the same parts."
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || !KEYS[e.key]) return; // not while a button inside has the keys
          e.preventDefault();
          KEYS[e.key]();
        }}
        onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
        onPointerMove={(e) => {
          if (e.buttons) return setHover(null);
          const part = hit(e);
          setHover(part ? { part, x: e.clientX, y: e.clientY } : null);
        }}
        onPointerLeave={() => setHover(null)}
        onPointerUp={(e) => {
          const s = down.current;
          down.current = null;
          if (!s || Math.abs(e.clientX - s.x) + Math.abs(e.clientY - s.y) > 4) return; // a drag turned the model
          choose(hit(e));
        }}
      >
        <span className="m3d-dl" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
          <button className="btn quiet" onClick={resetView}>
            Reset view
          </button>
          <button className="btn quiet" onClick={download}>
            Download .glb
          </button>
        </span>
      </div>
      {exportFailed && (
        <p className="error" role="alert">
          The model could not be saved as a .glb file. Try again, or use another browser.
        </p>
      )}
      {hover && d && (
        <div className="wall-tip" role="tooltip" style={{ right: Math.max(8, window.innerWidth - hover.x + 16), top: hover.y + 12 }}>
          <b>{d.title}</b>
          <div className="num">{d.line}</div>
          <div className="num">
            {fmt(d.kg)} kgCO₂e
            {d.kg > 0 && <span> · {fmt(pct(d.kg), 1)}% of the building</span>}
            {d.kg > 0 && d.m2 > 0 && <span className="muted"> · {fmt(d.kg / d.m2, 1)} per m²</span>}
          </div>
        </div>
      )}
      <div className="m3d-side">
      {colour === "carbon" && (
        <div className="plan-legend small m3d-ramp">
          <span className="muted">Each part&apos;s share of the building&apos;s carbon</span>
          {[...SHARE_BREAKS, null].map((hi, i) => (
            <span key={i}>
              <i className="sw block-sw" style={{ background: `var(--heat-${i + 1})` }} />
              <span className="num">{hi === null ? `${SHARE_BREAKS[i - 1]}% and over` : i === 0 ? `under ${hi}%` : `${SHARE_BREAKS[i - 1]}–${hi}%`}</span>
            </span>
          ))}
          {uncounted && (
            <span>
              <i className="sw block-sw" style={{ background: "var(--heat-0)" }} />
              no carbon row
            </span>
          )}
        </div>
      )}

      <table className="plain compact m3d-parts">
        <thead>
          <tr>
            <th>Parts of the building</th>
            <th className="r">kgCO₂e</th>
            <th className="r">%</th>
          </tr>
        </thead>
        <tbody>
          {elements.map((e) => (
            <tr
              key={e.id}
              className={`pickable${p.element === e.id ? " picked" : ""}`}
              tabIndex={0}
              aria-selected={p.element === e.id}
              onPointerEnter={() => setRowHover(e.id)}
              onPointerLeave={() => setRowHover(null)}
              onFocus={() => setRowHover(e.id)}
              onBlur={() => setRowHover(null)}
              onClick={() => pickElement(e.id)}
              onKeyDown={(ev) => {
                if (ev.key !== "Enter" && ev.key !== " ") return;
                ev.preventDefault();
                pickElement(e.id);
              }}
            >
              <td>
                <i className="sw block-sw" style={{ background: elementColor(ELEMENTS.find((x) => x.id === e.id)!) }} />
                {e.label}
              </td>
              <td className="r num">{fmt(e.kg)}</td>
              <td className="r num">{fmt((100 * e.kg) / (total || 1))}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {model.notes.length > 0 && (
        <ul className="m3d-notes muted small">
          {model.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      </div>
    </div>
  );
}
