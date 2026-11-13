import { cookies } from "next/headers";
import { authEnabled, COOKIE, readSession } from "@/lib/auth";
import { apiEnabled, makeKey } from "@/lib/api/keys";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "private, no-store" };

/** Make an API key for the signed-in user. It is shown once and never stored. */
export async function POST() {
  const user = authEnabled() ? readSession((await cookies()).get(COOKIE)?.value) : "local";
  if (!user) return Response.json({ detail: "sign in first" }, { status: 401, headers: noStore });
  if (!apiEnabled()) return Response.json({ detail: "Set API_KEY_SECRET on the host to turn the API on." }, { status: 503, headers: noStore });
  return Response.json({ user, ...makeKey(user) }, { headers: noStore });
}

/** Whether the API is switched on (no secrets, only yes/no). */
export async function GET() {
  return Response.json({ enabled: apiEnabled() }, { headers: noStore });
}
