import { z } from "zod";
import { markVerified, spendEmailToken } from "@/lib/accounts";
import { sendVerifyEmail } from "@/lib/auth-flow";
import { body, json, problem, tooMany } from "@/lib/http";
import { clientIp, firstFull, record } from "@/lib/ratelimit";
import { authMode, currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const Body = z.object({ token: z.string().min(1).max(200) });

/** Confirms an email address from the emailed link. */
export async function POST(req: Request) {
  if (authMode() !== "accounts") return problem(503, "Accounts are not set up.");
  const input = await body(req, Body);
  if (input instanceof Response) return input;
  const bucket = `token:ip:${clientIp(req)}`;
  const wait = await firstFull([{ bucket, max: 20, windowSec: 900 }]);
  if (wait) return tooMany(wait);
  const userId = await spendEmailToken(input.token, "verify");
  if (!userId) {
    await record(bucket);
    return problem(400, "This link has expired or was already used.");
  }
  await markVerified(userId);
  return json({ ok: true });
}

/** Sends a fresh link to the signed-in user. */
export async function PUT(req: Request) {
  const user = await currentUser();
  if (!user || authMode() !== "accounts") return problem(401, "sign in first");
  if (user.verified) return json({ ok: true });
  const bucket = `verify-mail:${user.id}`;
  const wait = await firstFull([{ bucket, max: 3, windowSec: 3600 }]);
  if (wait) return tooMany(wait);
  await record(bucket);
  return (await sendVerifyEmail(user, req)) ? json({ ok: true }) : problem(503, "Email is not set up on this site.");
}
