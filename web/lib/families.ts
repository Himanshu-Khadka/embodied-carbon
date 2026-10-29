// Material families: what a BoQ row is made of. The chart splits every
// building part by these. Order = colour slot = stacking order (it is the
// validated order, so keep it).

export interface Family {
  id: string;
  label: string;
  slot: number | null; // categorical colour slot; null = neutral (not a material)
}

export const FAMILIES: Family[] = [
  { id: "concrete", label: "Concrete and gravel", slot: 1 },
  { id: "wood", label: "Wood", slot: 2 },
  { id: "insulation", label: "Insulation", slot: 3 },
  { id: "windows", label: "Windows and glass", slot: 4 },
  { id: "gypsum", label: "Gypsum board", slot: 5 },
  { id: "cladding", label: "Cladding and roofing", slot: 6 },
  { id: "steel", label: "Steel", slot: 7 },
  { id: "estimate", label: "Rough estimate (no drawing)", slot: null },
  { id: "other", label: "Other", slot: null },
];

const RULES: [RegExp, string][] = [
  [/^benchmark$/, "estimate"],
  [/concrete|gravel|mpa/i, "concrete"],
  [/lumber|plywood|joist|osb|timber/i, "wood"],
  [/batt|wool|xps|eps|insulation|loose_fill|cellulose|foam/i, "insulation"],
  [/gypsum/i, "gypsum"], // before windows: glass-mat gypsum is gypsum
  [/window|glass/i, "windows"],
  [/steel|rebar|pipe|plate/i, "steel"], // before cladding: steel roofing is steel
  [/cladding|siding|shingle|roofing/i, "cladding"],
];

export function familyOf(material: string): Family {
  const id = RULES.find(([re]) => re.test(material))?.[1] ?? "other";
  return FAMILIES.find((f) => f.id === id)!;
}

/** CSS colour for a family: a validated series slot, or the neutral fill. */
export function familyColor(f: Family): string {
  return f.slot ? `var(--series-${f.slot})` : "var(--series-neutral)";
}
