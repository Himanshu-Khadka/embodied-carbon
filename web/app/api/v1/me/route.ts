import { authorize } from "@/lib/api/guard";
import { perHour } from "@/lib/api/limit";

export const dynamic = "force-dynamic";

/** Check a key works. Does not count toward the limit. */
export async function GET(req: Request) {
  const caller = await authorize(req);
  if (caller instanceof Response) return caller;
  return Response.json({ user: caller.user, key_id: caller.keyId, estimates_per_hour: perHour() }, { headers: { "cache-control": "no-store" } });
}
