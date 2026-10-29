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
  const i = ELEMENTS.indexOf(e);
  return i < 0 ? "var(--neutral)" : `var(--el-${i + 1})`;
}
