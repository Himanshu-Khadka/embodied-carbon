import { z } from "zod";
import { accountUser } from "@/lib/account-route";
import { body, json, problem } from "@/lib/http";
import { deleteProject, loadProject, renameProject } from "@/lib/projects";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** The saved report, as the engine gave it. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const report = await loadProject(user.id, id);
  return report ? json({ ...(report as object), project_id: id }) : problem(404, "no such project");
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
  return (await deleteProject(user.id, id)) ? json({ ok: true }) : problem(404, "no such project");
}
