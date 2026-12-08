import { getPrefs, savePrefs } from "@/lib/accounts";
import { accountUser } from "@/lib/account-route";
import { body, json } from "@/lib/http";
import { authMode, currentUser } from "@/lib/session";
import { Prefs } from "@/lib/prefs";

export const dynamic = "force-dynamic";

/** Defaults for new reports. Empty without accounts. */
export async function GET() {
  if (authMode() !== "accounts") return json({ prefs: {} });
  const user = await currentUser();
  return json({ prefs: user ? await getPrefs(user.id) : {} });
}

export async function PUT(req: Request) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const input = await body(req, Prefs.strict());
  if (input instanceof Response) return input;
  await savePrefs(user.id, input);
  return json({ prefs: input });
}
