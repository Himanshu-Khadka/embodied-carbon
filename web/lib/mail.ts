// Outgoing email (password reset, email check). Plain text only.
//   SMTP_URL   smtps://user:password@smtp.hostinger.com:465  (Hostinger email works)
//   MAIL_FROM  "Carbon Ledger <no-reply@yourdomain>"
// Without SMTP_URL: in development the message is written to the log so you can click the link;
// in production nothing is sent and the pages say email is not set up.

import nodemailer, { type Transporter } from "nodemailer";
import { log } from "@/lib/log";

let transport: Transporter | null = null;

export function mailEnabled(): boolean {
  return !!process.env.SMTP_URL || process.env.NODE_ENV !== "production";
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export const outbox: Mail[] = []; // tests read what would have been sent

export async function send(mail: Mail): Promise<boolean> {
  if (!process.env.SMTP_URL) {
    if (process.env.NODE_ENV === "production") return false;
    outbox.push(mail);
    if (process.env.NODE_ENV !== "test") console.log(`\n--- mail to ${mail.to}: ${mail.subject}\n${mail.text}\n---\n`);
    return true;
  }
  transport ??= nodemailer.createTransport(process.env.SMTP_URL);
  try {
    await transport.sendMail({ from: process.env.MAIL_FROM || "Carbon Ledger <no-reply@localhost>", ...mail });
    log.info("mail sent", { subject: mail.subject });
    return true;
  } catch (e) {
    log.error("mail failed", { subject: mail.subject, error: e });
    return false;
  }
}

/** Absolute link for emails. Always from APP_URL in production: building it from the request's
 * Host header would let an attacker send a victim a reset link pointing at their own site. */
export function appUrl(req?: Request): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (process.env.NODE_ENV === "production") throw new Error("set APP_URL (https://your-site) for email links");
  return req ? new URL(req.url).origin : "http://localhost:3000";
}
