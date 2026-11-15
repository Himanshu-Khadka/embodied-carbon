import { engine, fail } from "@/lib/engine";
import { crossSite } from "@/lib/security";
import { userFromRequest } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Rows for a template (deck, slab, fence, wall) from its dimensions. */
export async function POST(req: Request) {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  if (!(await userFromRequest(req))) return fail(401, "sign in first");
  const body = await req.json().catch(() => null);
  if (!body || typeof body.id !== "string") return fail(400, "send {\"id\": \"deck\", \"params\": {...}}");
  return engine("/api/items/template", {
    method: "POST",
    body: JSON.stringify({ id: body.id.slice(0, 40), params: body.params ?? {} }),
    headers: { "content-type": "application/json" },
  });
}
