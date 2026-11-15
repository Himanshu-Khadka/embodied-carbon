import { engine, fail } from "@/lib/engine";
import { crossSite } from "@/lib/security";
import { authMode, userFromRequest } from "@/lib/session";
import { log } from "@/lib/log";
import { saveProject } from "@/lib/projects";

export const dynamic = "force-dynamic";

const MAX_BYTES = 512 * 1024; // 500 rows of text fit easily

/** A material list (no drawing set) estimated by the engine (items.py), saved like a drawing set. */
export async function POST(req: Request) {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  const user = await userFromRequest(req);
  if (!user) return fail(401, "sign in first");
  const text = await req.text();
  if (text.length > MAX_BYTES) return fail(413, "this list is too long; split it into two estimates");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, "send the list as JSON");
  }
  const res = await engine("/api/items", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  if (!res.ok || authMode() !== "accounts") return res;
  const report = await res.json();
  let projectId: string | null = null;
  try {
    projectId = await saveProject(user, report);
  } catch (e) {
    log.error("project not saved", { user: user.id, error: e });
  }
  return Response.json({ ...report, project_id: projectId });
}
