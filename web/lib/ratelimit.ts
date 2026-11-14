// Rate limits for sign-in, sign-up and reset emails. Counted in the database when there is one
// (survives restarts, shared by every server), else in memory.

import { dbEnabled, one, run } from "@/lib/db";

const memory = new Map<string, number[]>();

export interface Limit {
  bucket: string; // e.g. "login:ip:1.2.3.4"
  max: number; // events allowed
  windowSec: number; // per this many seconds
}

/** Seconds to wait if the bucket is full, else 0. Does not count anything. */
export async function retryAfter({ bucket, max, windowSec }: Limit, now = Date.now()): Promise<number> {
  if (!dbEnabled()) {
    const recent = (memory.get(bucket) ?? []).filter((t) => now - t < windowSec * 1000);
    memory.set(bucket, recent);
    return recent.length >= max ? Math.max(1, Math.ceil((recent[0] + windowSec * 1000 - now) / 1000)) : 0;
  }
  const since = new Date(now - windowSec * 1000);
  const row = await one<{ n: number; first: Date | null }>(
    "SELECT COUNT(*) AS n, MIN(at) AS first FROM rate_events WHERE bucket = ? AND at > ?",
    [bucket, since],
  );
  if (!row || Number(row.n) < max || !row.first) return 0;
  return Math.max(1, Math.ceil((new Date(row.first).getTime() + windowSec * 1000 - now) / 1000));
}

/** Count one event in the bucket. */
export async function record(bucket: string, now = Date.now()): Promise<void> {
  if (!dbEnabled()) {
    memory.set(bucket, [...(memory.get(bucket) ?? []), now]);
    return;
  }
  await run("INSERT INTO rate_events (bucket, at) VALUES (?, ?)", [bucket, new Date(now)]);
  if (Math.random() < 0.02) await run("DELETE FROM rate_events WHERE at < ?", [new Date(now - 2 * 86400_000)]);
}

/** The first full bucket's wait in seconds, or 0. */
export async function firstFull(limits: Limit[]): Promise<number> {
  for (const l of limits) {
    const wait = await retryAfter(l);
    if (wait) return wait;
  }
  return 0;
}

export function clientIp(req: Request): string {
  // Hostinger's proxy puts the visitor first in X-Forwarded-For
  return (req.headers.get("x-forwarded-for")?.split(",")[0] || req.headers.get("x-real-ip") || "unknown").trim().slice(0, 45);
}

export function resetMemoryLimits() {
  memory.clear();
}
