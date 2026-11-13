// Per-key rate limit, kept in memory (one server process on Hostinger).
// Each estimate runs the engine for 20 s to a few minutes and may pay for an AI call,
// so the default is low. API_RATE_PER_HOUR changes it.

const HOUR = 3600_000;
const hits = new Map<string, number[]>();

export function perHour(): number {
  const n = Number(process.env.API_RATE_PER_HOUR);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

/** Records a call. Returns seconds to wait when over the limit, else 0. */
export function takeSlot(keyId: string, now = Date.now()): number {
  const recent = (hits.get(keyId) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= perHour()) {
    hits.set(keyId, recent);
    return Math.ceil((recent[0] + HOUR - now) / 1000);
  }
  recent.push(now);
  hits.set(keyId, recent);
  return 0;
}

export function resetLimits() {
  hits.clear();
}
