import { revokeKey } from "@/lib/api/keys";
import { accountUser } from "@/lib/account-route";
import { json, problem } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Revoke one of your own keys; it stops working at once. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  return (await revokeKey(user.id, id)) ? json({ ok: true }) : problem(404, "no such key");
}
