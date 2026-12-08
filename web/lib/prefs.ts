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

/** Products the engine can put where the drawings leave the choice open (src/embodied_carbon/ranges.py, ROLES). */
export const BUILD = {
  cladding: { label: "Cladding", options: { fibre_cement_cladding: "Fibre cement", vinyl_siding: "Vinyl siding", steel_roofing: "Steel siding" } },
  roofing: { label: "Roofing", options: { steel_roofing: "Steel roof", asphalt_shingles: "Asphalt shingles" } },
  cavity: { label: "Batt insulation", options: { fibreglass_batt: "Glass fibre batts", mineral_wool_batt: "Stone wool batts", cellulose_dense_pack: "Dense-pack cellulose" } },
  loose_fill: { label: "Loose fill insulation", options: { fibreglass_loose_fill: "Glass fibre loose fill", cellulose_dense_pack: "Cellulose" } },
  rigid: { label: "Rigid insulation", options: { xps_insulation: "XPS foam", eps_insulation: "EPS foam", mineral_wool_board: "Stone wool board" } },
} as const;
export type Role = keyof typeof BUILD;
export const ROLES = Object.keys(BUILD) as Role[];

const product = (role: Role) => z.string().refine((v) => v in BUILD[role].options, "not a product on file").optional();

/** A carbon limit the builder set for themselves: a city, country or client the app has no limit on file for. */
export const Limit = z.object({
  place: z.string().trim().min(1).max(60),
  name: z.string().trim().max(80).optional(),
  scope: z.enum(["A1-A3", "A1-C4"]),
  limit: z.number().min(1).max(5000), // kgCO2e per m2 of floor
});
export type Limit = z.infer<typeof Limit>;

/** Regions the engine has carbon factors for (src/embodied_carbon/region.py). */
export const REGIONS = { CA: "Canada", US: "United States", EU: "Europe" } as const;
export type Region = keyof typeof REGIONS;
export const isRegion = (v: unknown): v is Region => typeof v === "string" && v in REGIONS;

export const Prefs = z.object({
  region: z.enum(["CA", "US", "EU"]).optional(), // whose EPD data new reports use; Canada when unset
  jurisdiction: z.string().trim().max(60).optional(), // pre-fills the report's jurisdiction; any place, not only the listed ones
  pile_length_m: z.number().min(1).max(30).optional(), // default screw pile length when drawings leave it open
  pile_helices: z.number().int().min(1).max(4).optional(), // helix plates per pile, likewise
  pile_helix_mm: z.number().min(100).max(1000).optional(), // helix plate diameter
  build: z.object({ cladding: product("cladding"), roofing: product("roofing"), cavity: product("cavity"), loose_fill: product("loose_fill"), rigid: product("rigid") }).strict().optional(),
  limits: z.array(Limit).max(10).optional(),
  include_assumed: z.boolean().optional(), // count values that are not on the drawings at their assumed value
});
export type Prefs = z.infer<typeof Prefs>;

/** The usual build as the engine's builder profile (ranges.apply_profile): it fills only what the drawings leave open. */
export function profileOf(p: Prefs): Record<string, unknown> | null {
  const all = { ...(p.pile_helices && { helices: p.pile_helices }), ...(p.pile_helix_mm && { helix_mm: p.pile_helix_mm }) };
  const out = {
    ...(p.pile_length_m && { pile_length_m: p.pile_length_m }),
    ...(Object.keys(all).length > 0 && { piles: { all } }),
    ...Object.fromEntries(Object.entries(p.build ?? {}).filter(([, v]) => v)),
  };
  return Object.keys(out).length ? { name: "your usual build", ...out } : null;
}
export function readPrefs(raw: string | null | undefined): Prefs {
  try {
    const parsed = Prefs.safeParse(JSON.parse(raw ?? "{}"));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}
