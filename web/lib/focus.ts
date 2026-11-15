import { elementIn } from "./elements";
import { familyOf } from "./families";
import type { Report } from "./types";

/** What the reader points at or pinned: an element, a material family, both, or one row. */
export interface Focus {
  element?: string;
  family?: string;
  row?: number;
}

export function matches(r: Report, i: number, f: Focus | null): boolean {
  if (!f) return true;
  if (f.row != null) return f.row === i;
  const row = r.boq[i];
  return (!f.element || elementIn(r, row.category).id === f.element) && (!f.family || familyOf(row.material).id === f.family);
}

export const sameFocus = (a: Focus | null, b: Focus | null) =>
  !!a && !!b && a.element === b.element && a.family === b.family && a.row === b.row;
