import { engine, fail } from "@/lib/engine";
import { isRegion } from "@/lib/prefs";

export const dynamic = "force-dynamic";

// Sample names look like AB_ADU_01. Anything else never reaches the engine.
const NAME = /^[A-Za-z0-9_-]{1,80}$/;

export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  if (!NAME.test(name)) return fail(404, `no drawing set called ${name}`);
  const region = new URL(req.url).searchParams.get("region");
  const res = await engine(`/api/samples/${encodeURIComponent(name)}${isRegion(region) && region !== "CA" ? `?region=${region}` : ""}`);
  if (!res.ok) return res;
  // where the report's source links find the PDF (app/api/source)
  return Response.json({ ...(await res.json()), drawing: `/api/source/sample/${name}` });
}
