import { engine } from "@/lib/engine";

export const dynamic = "force-dynamic";

export async function GET() {
  const res = await engine("/api/health");
  res.headers.set("cache-control", "no-store"); // the host's cache served stale health before
  return res;
}
