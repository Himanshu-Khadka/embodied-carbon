import { apiEnabled, makeKey } from "@/lib/api/keys";
import { json, problem } from "@/lib/http";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Make an API key for the signed-in user. It is shown once and never stored. */
export async function POST() {
  const user = await currentUser();
  if (!user) return problem(401, "sign in first");
  if (!apiEnabled()) return problem(503, "Set API_KEY_SECRET on the host to turn the API on.");
  return json({ user: user.email, ...makeKey(user.id) });
}

/** Whether the API is switched on (no secrets, only yes/no). */
export async function GET() {
  return json({ enabled: apiEnabled() });
}
