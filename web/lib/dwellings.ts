// Number of homes in the building, for a per-dwelling figure on multi-unit sets.
// Read from the drawings where they state it ("NUMBER OF UNITS 4", unit labels on the plans),
// else from the set's name ("Fourplex", "Sixplex"), or the user types it. Never a silent guess: the source is shown.

const WORDS: [RegExp, number][] = [
  [/\bduplex/i, 2],
  [/\btriplex/i, 3],
  [/\b(fourplex|quadplex|4-?plex)/i, 4],
  [/\b(fiveplex|5-?plex)/i, 5],
  [/\b(sixplex|6-?plex)/i, 6],
  [/\b(eightplex|8-?plex)/i, 8],
];

/** Dwellings named in the set's file name, or null. */
export function unitsFromName(name: string): number | null {
  const words = name.replace(/[_]+/g, " ");
  for (const [re, n] of WORDS) if (re.test(words)) return n;
  return null;
}

/** Dwellings to divide by: typed value, else what the drawings state, else the name, else 1. */
export function dwellings(typed: string | undefined, name: string, read?: { n: number; page: number } | null): { n: number; from: "entered" | "drawings" | "name" | "default"; page?: number } {
  const t = parseInt(typed ?? "", 10);
  if (t > 0) return { n: t, from: "entered" };
  if (read && read.n > 0) return { n: read.n, from: "drawings", page: read.page };
  const fromName = unitsFromName(name);
  return fromName ? { n: fromName, from: "name" } : { n: 1, from: "default" };
}
