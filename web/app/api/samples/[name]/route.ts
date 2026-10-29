import { engine, fail } from "@/lib/engine";

export const dynamic = "force-dynamic";

// Sample names look like AB_ADU_01. Anything else never reaches the engine.
const NAME = /^[A-Za-z0-9_-]{1,80}$/;

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  if (!NAME.test(name)) return fail(404, `no drawing set called ${name}`);
  return engine(`/api/samples/${encodeURIComponent(name)}`);
}
