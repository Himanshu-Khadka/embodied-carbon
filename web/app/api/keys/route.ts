import { z } from "zod";
import { apiEnabled, createStoredKey, listKeys, makeKey } from "@/lib/api/keys";
import { dbEnabled } from "@/lib/db";
import { body, json, problem } from "@/lib/http";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_KEYS = 20;
const Body = z.object({ name: z.string().trim().max(60).optional() });

/** Make an API key for the signed-in user. The full key is shown once. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return problem(401, "sign in first");
  if (!apiEnabled()) return problem(503, "Set API_KEY_SECRET on the host to turn the API on.");
  if (!dbEnabled()) return json({ user: user.email, ...makeKey(user.id) });
  const input = await body(req, Body.default({}));
  if (input instanceof Response) return input;
  if ((await listKeys(user.id)).length >= MAX_KEYS) return problem(400, `At most ${MAX_KEYS} keys. Revoke one first.`);
  return json({ user: user.email, ...(await createStoredKey(user.id, input.name ?? "")) }, 201);
}

/** Whether the API is on, and the signed-in user's keys (never the keys themselves). */
export async function GET() {
  const user = await currentUser();
  const keys = user && dbEnabled() ? await listKeys(user.id) : [];
  return json({ enabled: apiEnabled(), stored: dbEnabled(), keys });
}
