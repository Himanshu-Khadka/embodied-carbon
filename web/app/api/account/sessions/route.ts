import { accountUser } from "@/lib/account-route";
import { json } from "@/lib/http";
import { q } from "@/lib/db";
import { endAllSessions, sha256, tokenFrom } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Devices signed in to this account. */
export async function GET(req: Request) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const mine = sha256(tokenFrom(req) ?? "");
  const rows = await q<{ token_hash: string; created_at: Date; last_seen_at: Date; user_agent: string | null }>(
    "SELECT token_hash, created_at, last_seen_at, user_agent FROM sessions WHERE user_id = ? AND expires_at > UTC_TIMESTAMP() ORDER BY last_seen_at DESC",
    [user.id],
  );
  return json({
    sessions: rows.map((r) => ({ current: r.token_hash === mine, created_at: r.created_at, last_seen_at: r.last_seen_at, device: r.user_agent })),
  });
}

/** Sign out every other device. */
export async function DELETE(req: Request) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  await endAllSessions(user.id, tokenFrom(req));
  return json({ ok: true });
}
