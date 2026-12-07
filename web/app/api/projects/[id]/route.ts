import { z } from "zod";
import { accountUser } from "@/lib/account-route";
import { body, json, problem } from "@/lib/http";
import { isSha } from "@/lib/drawings";
import { deleteProject, loadProject, renameProject } from "@/lib/projects";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** The saved report, as the engine gave it. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const report = (await loadProject(user.id, id)) as { file_sha?: unknown } | null;
  if (!report) return problem(404, "no such project");
  return json({ ...report, project_id: id, drawing: isSha(report.file_sha) ? `/api/source/project/${id}` : undefined });
}

const Rename = z.object({ name: z.string().trim().min(1).max(200) });

export async function PATCH(req: Request, { params }: Ctx) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const input = await body(req, Rename);
  if (input instanceof Response) return input;
  const { id } = await params;
  return (await renameProject(user.id, id, input.name)) ? json({ ok: true }) : problem(404, "no such project");
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const done = await deleteProject(user.id, id);
  if (done === "kept") return problem(502, "The drawing set could not be deleted just now, so the project was kept. Try again in a minute.");
  return done === "deleted" ? json({ ok: true }) : problem(404, "no such project");
}
