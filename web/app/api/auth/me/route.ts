import { mailEnabled } from "@/lib/mail";
import { dbStatus } from "@/lib/db";
import { json } from "@/lib/http";
import { authMode, currentUser } from "@/lib/session";
import { signupOpen } from "@/lib/auth-flow";

export const dynamic = "force-dynamic";

/** Who is signed in, and which sign-in features this site has. */
export async function GET() {
  const mode = authMode();
  const database = await dbStatus();
  return json({
    mode,
    database, // "error" comes with a short reason, so a wrong database setting is easy to spot on the sign-in page
    user: database.state === "error" ? null : await currentUser(),
    signup: mode === "accounts" && signupOpen(),
    reset: mode === "accounts" && mailEnabled(),
  });
}
