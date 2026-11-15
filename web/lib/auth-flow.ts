// Shared pieces of the sign-in routes.
import { appUrl, mailEnabled, send } from "@/lib/mail";
import { makeEmailToken } from "@/lib/accounts";
import type { User } from "@/lib/session";

export const signupOpen = () => (process.env.SIGNUP ?? "open") !== "closed";

export async function sendVerifyEmail(user: User, req: Request): Promise<boolean> {
  if (!mailEnabled()) return false;
  const token = await makeEmailToken(user.id, "verify");
  return send({
    to: user.email,
    subject: "Confirm your email for Carbon Ledger",
    text: `Hi ${user.name},\n\nConfirm this is your email address:\n${appUrl(req)}/verify?token=${token}\n\nThe link works for 7 days. If you did not make a Carbon Ledger account, ignore this email.\n`,
  });
}

export async function sendResetEmail(user: User, req: Request): Promise<boolean> {
  const token = await makeEmailToken(user.id, "reset");
  return send({
    to: user.email,
    subject: "Reset your Carbon Ledger password",
    text: `Hi ${user.name},\n\nSet a new password here:\n${appUrl(req)}/reset?token=${token}\n\nThe link works for 1 hour and only once. If you did not ask for this, ignore this email; your password stays the same.\n`,
  });
}
