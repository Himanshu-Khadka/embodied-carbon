import { engine, fail } from "@/lib/engine";
import { crossSite } from "@/lib/security";
import { authMode, userFromRequest } from "@/lib/session";
import { getPrefs } from "@/lib/accounts";
import { profileOf } from "@/lib/prefs";
import { log } from "@/lib/log";
import { dropUnused, isSha, sweepDrawings } from "@/lib/drawings";
import { saveProject } from "@/lib/projects";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_BYTES = 150 * 1024 * 1024; // full drawing sets run 20-80 MB

export async function POST(req: Request) {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  const user = await userFromRequest(req);
  if (!user) return fail(401, "sign in first");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(400, "upload a PDF drawing set");
  }
  const file = form.get("file");
  const isIfc = file instanceof File && file.name.toLowerCase().endsWith(".ifc"); // a BIM model, read as a material list
  if (!(file instanceof File) || !(isIfc || file.name.toLowerCase().endsWith(".pdf")))
    return fail(400, "upload a PDF drawing set or an IFC model");
  if (file.size > MAX_BYTES) return fail(413, "this PDF is over 150 MB; split the set and try again");
  const head = new TextDecoder().decode(await file.slice(0, 12).arrayBuffer());
  if (!head.startsWith(isIfc ? "ISO-10303-21" : "%PDF-")) return fail(422, `could not read this file: it is not ${isIfc ? "an IFC model" : "a PDF"}`);

  // One mode by default: the engine runs the drawing rules and asks AI only where they leave a gap.
  // ?engine=rules|api still forces one path (for testing).
  const asked = new URL(req.url).searchParams.get("engine");
  const params = new URLSearchParams();
  if (asked === "rules" || asked === "api") params.set("engine", asked);
  // the account's usual build fills only what the drawings leave open (engine: ranges.apply_profile)
  const prefs = authMode() === "accounts" ? await getPrefs(user.id) : {};
  const profile = profileOf(prefs);
  if (profile) params.set("profile", JSON.stringify(profile));
  if (prefs.region && prefs.region !== "CA") params.set("region", prefs.region); // that region's carbon factors
  // with accounts the engine keeps the PDF, so the saved report can open the page a number came from
  if (authMode() === "accounts" && !isIfc) params.set("keep", "1");
  const query = params.size ? `?${params}` : "";
  const body = new FormData();
  body.append("file", file, file.name);
  const res = await engine(`/api/takeoff${query}`, { method: "POST", body }); // engine route name
  if (!res.ok || authMode() !== "accounts") return res;

  // keep the report, so the project opens again without re-reading the PDF
  const report = await res.json();
  let projectId: string | null = null;
  try {
    // the reader pressed Cancel or closed the tab while the engine worked: keep nothing
    if (!req.signal.aborted) projectId = await saveProject(user, report);
  } catch (e) {
    log.error("project not saved", { user: user.id, error: e }); // the user still gets the result
  }
  try {
    if (!projectId) await dropUnused([report.file_sha]); // not saved: nothing may point at the PDF
    await sweepDrawings();
  } catch (e) {
    log.error("kept drawings not tidied", { user: user.id, error: e }); // the next read sweeps again
  }
  const drawing = projectId && isSha(report.file_sha) ? `/api/source/project/${projectId}` : undefined;
  return Response.json({ ...report, project_id: projectId, drawing });
}
