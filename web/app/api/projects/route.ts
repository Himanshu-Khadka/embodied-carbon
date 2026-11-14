import { accountUser } from "@/lib/account-route";
import { json } from "@/lib/http";
import { listProjects } from "@/lib/projects";
import { authMode } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The signed-in user's saved projects, newest first. Empty without accounts. */
export async function GET() {
  if (authMode() !== "accounts") return json({ projects: [] });
  const user = await accountUser();
  if (user instanceof Response) return user;
  return json({ projects: await listProjects(user.id) });
}
