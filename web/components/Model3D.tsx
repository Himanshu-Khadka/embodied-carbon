"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { ELEMENTS, elementColor } from "@/lib/elements";
import { fmt } from "@/lib/format";
import { buildModel, elementKg, type Part, partIs, signedArea } from "@/lib/model3d";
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
type Colour = "part" | "carbon";

const STEPS = 6; // carbon colour classes at most

/** Colour token step for class i of n, spread over the 6-step warm ramp. */
const rampStep = (i: number, n: number) => (n <= 1 ? 3 : 1 + Math.round((i * 5) / (n - 1)));

/** Read a colour token from the page so the model uses the report's palette. */
function token(name: string, fallback: string): THREE.Color {
  const v = typeof window === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return new THREE.Color(v || fallback);
}
const cssVar = (v: string) => v.replace(/^var\((--[\w-]+)\)$/, "$1");

/** Up to STEPS - 1 class breaks at quantiles of kg per m², rounded and distinct. */
export function carbonBreaks(values: number[]): number[] {
  const vals = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (vals.length < 2) return [];
  const nice = (v: number) => {
    const p = 10 ** Math.floor(Math.log10(v));
    return Math.round(v / p) * p;
  };
  const out: number[] = [];
  for (let i = 1; i < STEPS; i++) {
    const b = nice(vals[Math.floor((i * vals.length) / STEPS)]);
    if (b > vals[0] && !out.includes(b) && (!out.length || b > out[out.length - 1])) out.push(b);
  }
  return out;
}

const area = (poly: [number, number][]) => Math.abs(signedArea(poly));

/** What a part is called and how much carbon it carries, for the hover card and colours. */
export function describe(R: Report, kg: number[], edits: WallEdits, part: Part) {
  if (part.kind === "wall") {
    const g = wallGroups(R, part.plan).find((x) => x.key === part.group);
    const w = g?.walls.find((x) => x.id === part.id);
    const len = w ? (edits[w.id] ?? w.length_m) : 0;
    const total = g ? groupLength(g, edits) : 0;
    const share = total > 0 ? len / total : 0;
    const carbon = (g?.rows ?? []).reduce((a, i) => a + kg[i] * share, 0);
    return {
      title: `${part.exterior ? "Outside wall" : "Interior wall"}${w?.type ? ` ${w.type}` : ""}, ${part.storey.toLowerCase()} floor`,
      line: `${fmt(len, 2)} m × ${fmt(part.h, 2)} m = ${fmt(len * part.h, 1)} m²${edits[part.id] === 0 ? " · removed" : ""}`,
      kg: carbon,
      m2: len * part.h,
    };
  }
  const c = elementKg(R, kg, part.element, part.floor);
  const a = area(part.poly);
  if (part.kind === "slab") {
    const ground = part.element === "foundations";
    return {
      title: ground ? "Foundation and ground slab" : `${part.storey} floor structure`,
      line: `${fmt(a, 1)} m² ${ground ? "footprint" : "floor"}`,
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

function wallMesh(p: Extract<Part, { kind: "wall" }>): THREE.BufferGeometry {
  const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
  const g = new THREE.BoxGeometry(len, p.h, p.t);
  const [ux, uz] = [(p.b[0] - p.a[0]) / len, (p.b[1] - p.a[1]) / len];
  g.rotateY(Math.atan2(-uz, ux));
  const mx = (p.a[0] + p.b[0]) / 2 + (p.inward[0] * p.t) / 2;
  const mz = (p.a[1] + p.b[1]) / 2 + (p.inward[1] * p.t) / 2;
  g.translate(mx, p.y0 + p.h / 2, mz);
  return g;
}

function slabMesh(poly: [number, number][], y0: number, t: number): THREE.BufferGeometry {
  // shape y = -z, extruded along +z, then turned so the extrusion points up
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return g;
}

function roofMesh(p: Extract<Part, { kind: "roof" }>): THREE.BufferGeometry {
  if (!p.tris.length) return slabMesh(p.poly, p.y0, 0.25);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p.tris, 3));
  g.computeVertexNormals();
  return g;
}

/** 3D model of the measured building: drag to turn, wheel to zoom, click a part to pick it. */
export function Model3D(p: Props) {
  const R = p.report;
  const model = useMemo(() => buildModel(R), [R]);
  const [show, setShow] = useState<Show>("all");
  const [colour, setColour] = useState<Colour>("part");
  const [hover, setHover] = useState<{ part: Part; x: number; y: number } | null>(null);
  const [rowHover, setRowHover] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const three = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    group: THREE.Group;
    meshes: Map<string, { mesh: THREE.Mesh; part: Part }>;
  } | null>(null);

  const storeyOrder = useMemo(() => {
    const seen: string[] = [];
    for (const part of model.parts) if (part.kind !== "roof" && !seen.includes(part.storey)) seen.push(part.storey);
    return seen;
  }, [model]);
  const current = R.plans[p.plan] ? floorName(R.plans[p.plan]) : "";
  const visible = (part: Part) => {
    if (show === "all") return true;
    if (part.kind === "roof") return false;
    return storeyOrder.indexOf(part.storey) <= storeyOrder.indexOf(current);
  };

  const info = useMemo(() => new Map(model.parts.map((part) => [part.id, describe(R, p.kg, p.edits, part)])), [model, R, p.kg, p.edits]);
  const breaks = useMemo(() => carbonBreaks([...info.values()].map((d) => (d.m2 > 0 ? d.kg / d.m2 : 0))), [info]);
  // carbon of each building element, for the parts table
  const total = p.kg.reduce((a, b) => a + b, 0);
  const elements = ELEMENTS.map((e) => ({ ...e, kg: elementKg(R, p.kg, e.id) })).filter((e) => e.kg > 0);
  const element = rowHover ?? p.element;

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
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = token("--plan-paper", "#ffffff");
    scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d8d4, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-30, 50, 40);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(35, el.clientWidth / el.clientHeight, 0.1, 2000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 - 0.02; // stay above the ground
    const group = new THREE.Group();
    scene.add(group);
    three.current = { renderer, scene, camera, controls, group, meshes: new Map() };
    let raf = 0;
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    const ro = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      group.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      three.current = null;
    };
  }, []);

  // build the meshes when the model changes
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.group.clear();
    t.meshes.clear();
    const ink = token("--ink", "#111111");
    for (const part of model.parts) {
      const geo = part.kind === "wall" ? wallMesh(part) : part.kind === "slab" ? slabMesh(part.poly, part.y0, part.t) : roofMesh(part);
      const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, transparent: true });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = info.get(part.id)?.title ?? part.id;
      mesh.userData = { id: part.id };
      // outline the hard edges; the roof surface mesh only at its hips, ridges and valleys
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo, part.kind === "roof" ? 8 : 20),
        new THREE.LineBasicMaterial({ color: ink, transparent: true, opacity: 0.5 }),
      );
      edges.raycast = () => {}; // clicks go to the faces
      mesh.add(edges);
      t.group.add(mesh);
      t.meshes.set(part.id, { mesh, part });
    }
    const [sx, , sz] = model.size;
    const span = Math.max(sx, sz, 8);
    const size = Math.ceil(span * 1.4);
    const grid = new THREE.GridHelper(size, Math.round(size / 2), token("--rule", "#dadad6"), token("--rule", "#dadad6")); // 2 m squares
    grid.position.y = -0.26;
    grid.raycast = () => {};
    t.group.add(grid);
    // camera: from the front-left, above the eaves
    const height = model.size[1];
    t.controls.target.set(0, height / 2.5, 0);
    t.camera.position.set(-span * 1.15, height + span * 0.75, span * 1.35);
    t.camera.near = span / 200;
    t.camera.far = span * 40;
    t.camera.updateProjectionMatrix();
    t.controls.update();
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
    const ramp = Array.from({ length: STEPS }, (_, i) => token(`--el-${rampStep(i, breaks.length + 1)}`, "#cccccc"));
    const elCol = new Map(ELEMENTS.map((e) => [e.id, token(cssVar(elementColor(e)), "#cccccc")]));
    for (const { mesh, part } of t.meshes.values()) {
      const m = mesh.material as THREE.MeshLambertMaterial;
      mesh.visible = visible(part);
      const d = info.get(part.id)!;
      let c: THREE.Color;
      if (colour === "carbon") {
        const v = d.m2 > 0 ? d.kg / d.m2 : 0;
        c = ramp[breaks.filter((b) => v >= b).length];
      } else if (part.kind === "wall") c = part.exterior ? col.exterior : col.interior;
      else if (part.kind === "slab") c = part.element === "foundations" ? col.foundations : col.floors;
      else c = col.roof;
      const isWall = part.kind === "wall";
      const picked = p.pick?.part
        ? p.pick.part === part.id
        : isWall && (p.pick?.wall ? p.pick.wall === part.id : !!p.pick?.group && p.pick.group === part.group);
      // the charts point at an element or a floor: those parts take the chart's colour
      const charted = (!element || partIs(part, element)) && (!p.floor || part.floor === p.floor);
      const pointing = !p.pick && (element || p.floor);
      if (pointing && charted && colour === "part" && element) c = element === "openings" ? elCol.get("openings")! : (elCol.get(part.element) ?? c);
      const lit = (isWall && p.lit === part.group) || hover?.part.id === part.id;
      const removed = isWall && p.edits[part.id] === 0;
      const base = removed ? col.removed : picked ? col.accent : c;
      // everything not picked or charted fades, so the pick stands out
      const fade = p.pick ? !picked : pointing ? !charted : false;
      m.color.copy(fade ? base.clone().lerp(col.paper, 0.65) : base);
      m.emissive.set(lit && !picked ? 0x222222 : 0x000000);
      // the roof goes see-through when something under it is picked or charted
      const under = (p.pick && !picked) || (pointing && !charted);
      m.opacity = removed ? 0.3 : part.kind === "roof" && under ? 0.2 : 1;
      m.depthWrite = m.opacity === 1;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- visible() reads show/current
  }, [model, info, breaks, colour, show, current, p.pick, p.lit, p.edits, hover, element, p.floor]);

  const hit = (e: React.PointerEvent): Part | null => {
    const t = three.current;
    if (!t) return null;
    const r = t.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, t.camera);
    // a see-through roof lets clicks through to the parts under it
    const meshes = [...t.meshes.values()]
      .filter((x) => x.mesh.visible && !(x.part.kind === "roof" && (x.mesh.material as THREE.Material).opacity < 1))
      .map((x) => x.mesh);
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
      p.onElement(again ? null : part.element);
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
      () => setFailed(true),
      { binary: true, onlyVisible: true },
    );
  };

  const d = hover ? info.get(hover.part.id) : undefined;
  const lo = (i: number) => (i === 0 ? 0 : breaks[i - 1]);

  if (failed) return <p className="muted small">This browser can&apos;t draw the 3D model (WebGL is off).</p>;

  return (
    <div className="m3d">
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
          <button aria-pressed={colour === "part"} onClick={() => setColour("part")}>
            Parts
          </button>
          <button aria-pressed={colour === "carbon"} onClick={() => setColour("carbon")}>
            kgCO₂e per m²
          </button>
        </span>
      </div>
      <div
        ref={box}
        className="m3d-stage"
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
        <button className="m3d-dl btn quiet" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onClick={download}>
          Download .glb
        </button>
      </div>
      {hover && d && (
        <div className="wall-tip" role="tooltip" style={{ right: Math.max(8, window.innerWidth - hover.x + 16), top: hover.y + 12 }}>
          <b>{d.title}</b>
          <div className="num">{d.line}</div>
          <div className="num">
            {fmt(d.kg)} kgCO₂e{d.m2 > 0 && <span className="muted"> · {fmt(d.kg / d.m2, 1)} per m²</span>}
          </div>
        </div>
      )}
      {colour === "carbon" && breaks.length > 0 ? (
        <div className="plan-legend small m3d-ramp">
          <span className="muted">kgCO₂e per m²</span>
          {Array.from({ length: breaks.length + 1 }, (_, i) => (
            <span key={i}>
              <i className="sw" style={{ background: `var(--el-${rampStep(i, breaks.length + 1)})` }} />
              <span className="num">{i === breaks.length ? `${fmt(lo(i))}+` : `${fmt(lo(i))}–${fmt(breaks[i])}`}</span>
            </span>
          ))}
        </div>
      ) : null}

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
              onPointerEnter={() => setRowHover(e.id)}
              onPointerLeave={() => setRowHover(null)}
              onClick={() => {
                p.onPick(p.plan, null);
                p.onElement(p.element === e.id ? null : e.id);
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
  );
}
