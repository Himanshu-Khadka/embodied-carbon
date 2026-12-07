// Kept drawing sets. The PDF a signed-in user uploads stays on the engine (web.py, DRAWINGS_DIR),
// named by its SHA-256, so a source link in the report can open the page a number came from.
// A PDF is deleted when the last project that points at it goes; a sweep after each read deletes
// any that no project points at (a read that timed out or was cancelled, a delete the engine missed).

import { z } from "zod";
import { q } from "@/lib/db";
import { engine } from "@/lib/engine";
import { log } from "@/lib/log";

export const isSha = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

/** Deletes each PDF no project points at (leaving out project `except`). False when the engine could not delete one. */
export async function dropUnused(shas: unknown[], except = "0"): Promise<boolean> {
  let ok = true;
  for (const sha of new Set(shas.filter(isSha))) {
    const used = await q("SELECT 1 FROM projects WHERE pdf_sha = ? AND id <> ? LIMIT 1", [sha, except]);
    if (used.length) continue;
    const res = await engine(`/api/drawings/${sha}`, { method: "DELETE" });
    if (!res.ok) {
      log.error("kept drawing not deleted", { sha, status: res.status });
      ok = false;
    }
  }
  return ok;
}

const Kept = z.array(z.object({ sha: z.string().regex(/^[0-9a-f]{64}$/), age_s: z.number() }));
// an upload has its PDF on the engine before its project row exists: leave the young ones alone
const SETTLED_S = 3600;

/** Deletes kept PDFs that no project points at. Does nothing when the engine's list cannot be read. */
export async function sweepDrawings(): Promise<void> {
  const res = await engine("/api/drawings");
  const kept = Kept.safeParse(res.ok ? await res.json().catch(() => null) : null);
  if (kept.success) await dropUnused(kept.data.filter((d) => d.age_s > SETTLED_S).map((d) => d.sha));
}
