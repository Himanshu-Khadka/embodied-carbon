import { z } from "zod";
import { passwordMatches, setPassword } from "@/lib/accounts";
import { accountUser } from "@/lib/account-route";
import { body, json, problem, tooMany } from "@/lib/http";
import { log } from "@/lib/log";
import { firstFull, record } from "@/lib/ratelimit";
import { endAllSessions, tokenFrom } from "@/lib/session";

export const dynamic = "force-dynamic";

const Body = z.object({ current: z.string().min(1).max(200), password: z.string().min(1).max(200) });

/** Change the password; every other device is signed out. */
export async function POST(req: Request) {
  const user = await accountUser();
  if (user instanceof Response) return user;
  const input = await body(req, Body);
  if (input instanceof Response) return input;
  const bucket = `pwchange:${user.id}`;
  const wait = await firstFull([{ bucket, max: 8, windowSec: 900 }]);
  if (wait) return tooMany(wait);
  if (!(await passwordMatches(user.id, input.current))) {
    await record(bucket);
    return problem(403, "The current password is wrong.");
  }
  const bad = await setPassword(user, input.password);
  if (bad) return problem(400, bad);
  await endAllSessions(user.id, tokenFrom(req));
  log.info("password changed", { user: user.id });
  return json({ ok: true });
}
