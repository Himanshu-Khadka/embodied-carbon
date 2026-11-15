// Building elements, grouped the way the CMHC Building Performance Reports
// group them, so our numbers read side by side with theirs.

export interface Element {
  id: string;
  label: string;
  parts: string[]; // engine BoQ categories in this element
}

export const ELEMENTS: Element[] = [
  {
    id: "foundations",
    label: "Foundations",
    parts: ["Concrete", "Rebar", "Screw piles", "Slab insulation and base", "Foundation insulation"],
  },
  { id: "floors", label: "Upper floors", parts: ["Upper floors"] },
  { id: "roof", label: "Roof", parts: ["Roof"] },
  { id: "walls", label: "External walls", parts: ["Exterior walls"] },
  { id: "openings", label: "Windows and doors", parts: ["Windows and doors"] },
  { id: "interiors", label: "Interiors", parts: ["Interior walls"] },
];

const OTHER: Element = { id: "other", label: "Other", parts: [] };

export function elementOf(category: string): Element {
  return ELEMENTS.find((e) => e.parts.includes(category)) ?? OTHER;
}

export function elementColor(e: Element): string {
  const g = /^g(\d+)$/.exec(e.id); // a material list group
  if (g) return `var(--el-${(Number(g[1]) % ELEMENTS.length) + 1})`;
  const i = ELEMENTS.indexOf(e);
  return i < 0 ? "var(--neutral)" : `var(--el-${i + 1})`;
}

interface Grouped {
  kind?: string;
  boq: { category: string; kgco2e: number }[];
}
const groupCache = new WeakMap<object, Element[]>();

/** Elements of a report: building elements for a drawing set; for a material list,
 *  the groups the user named (Deck, Footings...), biggest first. */
export function elementsFor(r: Grouped): Element[] {
  if (r.kind !== "list") return ELEMENTS;
  const hit = groupCache.get(r);
  if (hit) return hit;
  const kg = new Map<string, number>();
  for (const row of r.boq) kg.set(row.category, (kg.get(row.category) ?? 0) + row.kgco2e);
  const out = [...kg.entries()].sort((a, b) => b[1] - a[1]).map(([c], i) => ({ id: `g${i}`, label: c, parts: [c] }));
  groupCache.set(r, out);
  return out;
}

/** The element a row belongs to, in this report's grouping. */
export function elementIn(r: Grouped, category: string): Element {
  return elementsFor(r).find((e) => e.parts.includes(category)) ?? OTHER;
}
