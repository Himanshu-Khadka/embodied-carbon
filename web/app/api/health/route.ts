import { dbStatus } from "@/lib/db";
import { engine } from "@/lib/engine";

export const dynamic = "force-dynamic";

/** The engine's health, plus whether this site can reach its database. */
export async function GET() {
  const [res, database] = await Promise.all([engine("/api/health"), dbStatus()]);
  let body: Record<string, unknown>;
  try {
    body = await res.json();
  } catch {
    body = { error: "engine did not answer" };
  }
  return Response.json(
    { ...body, database },
    { status: res.status, headers: { "cache-control": "no-store" } }, // the host's cache served stale health before
  );
}
