import { detailOf } from "@/lib/api/estimate";
import { apiError, authorize } from "@/lib/api/guard";
import { rowsOf, summarize } from "@/lib/api/summary";
import { engine } from "@/lib/engine";
import type { Report } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Estimate A1-A3 for a material list: JSON {"items": [...], "name"?, "floor_area_m2"?, "detail"?}. */
export async function POST(req: Request) {
  const caller = await authorize(req, { count: true });
  if (caller instanceof Response) return caller;
  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.items)) return apiError(400, 'send {"items": [{"description": "2x6 lumber", "qty": 100, "unit": "m"}]}');
  const detail = detailOf(body.detail ?? new URL(req.url).searchParams.get("detail"));
  const res = await engine("/api/items", {
    method: "POST",
    body: JSON.stringify({ name: body.name, floor_area_m2: body.floor_area_m2, items: body.items }),
    headers: { "content-type": "application/json" },
  });
  const data = await res.json().catch(() => ({ detail: `the engine answered ${res.status}` }));
  if (!res.ok) return apiError(res.status, data.detail ?? `the engine answered ${res.status}`);
  const report = data as Report;
  const out = detail === "full" ? report : detail === "rows" ? { ...summarize(report), rows: rowsOf(report) } : summarize(report);
  return Response.json(out, { headers: { "cache-control": "no-store" } });
}
