// Edits to a saved project, kept in this browser (localStorage) so a refresh or a new upload does not lose them.
// shortcut: this device only, save them with the project on the server when users ask to see edits on another device

import { z } from "zod";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
type Saved = { project_id?: string | null; version: number; boq: unknown[] };

const Sizes = z.object({ od_mm: z.number(), wall_mm: z.number(), length_m: z.number(), helices: z.number(), helix_mm: z.number(), helix_t_mm: z.number() }).partial();

const Draft = z.object({
  qty: z.array(z.number().nonnegative()), // one per BoQ row
  active: z.record(z.string(), z.string().optional()), // swap group -> chosen swap
  facts: z.object({ jurisdiction: z.string(), area: z.string(), pile: z.number(), units: z.string().optional() }),
  stages: z.array(z.string()), // life cycle stages counted
  walls: z.record(z.string(), z.number()), // wall id -> typed length
  picks: z.record(z.string(), z.string().optional()), // product picked per open choice
  piles: z.record(z.string(), Sizes), // pile type -> typed sizes
  confirmed: z.array(z.string()).default([]), // open values the builder confirmed (lib/confirm.ts)
});
export type Draft = z.infer<typeof Draft>;

// the engine version is in the key: a report read again by a newer engine may have other rows
const key = (r: Saved) => (r.project_id ? `cl-draft:${r.project_id}:v${r.version}` : null);

/** This browser's store; null where storage is switched off (some private windows) or on the server. */
export function deviceStore(): Store {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The edits kept for this saved project, or null when there are none that fit it. */
export function readDraft(store: Store, r: Saved): Draft | null {
  const k = key(r);
  const raw = k && store?.getItem(k);
  if (!raw) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = Draft.safeParse(json);
  return parsed.success && parsed.data.qty.length === r.boq.length ? parsed.data : null;
}

/** False when the edits could not be kept (no store, or it is full). */
export function writeDraft(store: Store, r: Saved, draft: Draft): boolean {
  const k = key(r);
  if (!k || !store) return false;
  try {
    store.setItem(k, JSON.stringify(draft));
    return true;
  } catch {
    return false; // storage full: the edits still live on the page
  }
}

export function clearDraft(store: Store, r: Saved): void {
  const k = key(r);
  if (k) store?.removeItem(k);
}
