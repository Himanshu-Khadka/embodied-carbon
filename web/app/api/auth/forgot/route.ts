import { z } from "zod";
import { normalEmail, userByEmail } from "@/lib/accounts";
import { sendResetEmail } from "@/lib/auth-flow";
import { body, json, problem, tooMany } from "@/lib/http";
import { log } from "@/lib/log";
import { mailEnabled } from "@/lib/mail";
import { clientIp, firstFull, record } from "@/lib/ratelimit";
import { authMode } from "@/lib/session";

export const dynamic = "force-dynamic";

const Body = z.object({ email: z.string().trim().min(3).max(254) });

/** Emails a reset link. Answers the same whether or not the account exists. */
export async function POST(req: Request) {
  if (authMode() !== "accounts" || !mailEnabled()) return problem(503, "Password reset by email is not set up. Contact support.");
  const input = await body(req, Body);
  if (input instanceof Response) return input;
  const email = normalEmail(input.email);
  const buckets = [`forgot:ip:${clientIp(req)}`, `forgot:email:${email}`];
  const wait = await firstFull([
    { bucket: buckets[0], max: 10, windowSec: 3600 },
    { bucket: buckets[1], max: 3, windowSec: 3600 },
  ]);
  if (wait) return tooMany(wait);
  await Promise.all(buckets.map((b) => record(b)));
  const user = await userByEmail(email);
  if (user && !(await sendResetEmail(user, req))) log.error("reset mail not sent", { user: user.id });
  return json({ ok: true });
}
