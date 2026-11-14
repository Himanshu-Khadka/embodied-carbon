import { z } from "zod";
import { setPassword, userById, spendEmailToken } from "@/lib/accounts";
import { body, json, problem, tooMany } from "@/lib/http";
import { log } from "@/lib/log";
import { weakPassword } from "@/lib/password";
import { clientIp, firstFull, record } from "@/lib/ratelimit";
import { authMode, endAllSessions } from "@/lib/session";

export const dynamic = "force-dynamic";

const Body = z.object({ token: z.string().min(1).max(200), password: z.string().min(1).max(200) });

/** Sets a new password from an emailed link, and signs out every device. */
export async function POST(req: Request) {
  if (authMode() !== "accounts") return problem(503, "Password reset is not set up.");
  const input = await body(req, Body);
  if (input instanceof Response) return input;
  const bucket = `token:ip:${clientIp(req)}`;
  const wait = await firstFull([{ bucket, max: 20, windowSec: 900 }]);
  if (wait) return tooMany(wait);
  // check strength before spending the link, so a weak first try doesn't burn it
  if (weakPassword(input.password)) return problem(400, weakPassword(input.password)!);

  const userId = await spendEmailToken(input.token, "reset");
  const user = userId ? await userById(userId) : null;
  if (!user) {
    await record(bucket);
    return problem(400, "This link has expired or was already used. Ask for a new one.");
  }
  const bad = await setPassword(user, input.password);
  if (bad) return problem(400, bad);
  await endAllSessions(user.id);
  log.info("password reset", { user: user.id });
  return json({ ok: true });
}
