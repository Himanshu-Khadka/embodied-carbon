// Per-user defaults, kept as JSON in users.prefs. Unknown or bad values are dropped, never trusted.
import { z } from "zod";

export const JURISDICTIONS = [
  "",
  "Alberta",
  "British Columbia",
  "Saskatchewan",
  "Manitoba",
  "Ontario",
  "Quebec",
  "Atlantic Canada",
  "Territories",
] as const;

export const Prefs = z.object({
  jurisdiction: z.string().max(40).optional(), // pre-fills the report's jurisdiction
  pile_length_m: z.number().min(1).max(30).optional(), // default screw pile length when drawings leave it open
});
export type Prefs = z.infer<typeof Prefs>;

export function readPrefs(raw: string | null | undefined): Prefs {
  try {
    const parsed = Prefs.safeParse(JSON.parse(raw ?? "{}"));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}
