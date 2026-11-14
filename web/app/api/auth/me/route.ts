import { mailEnabled } from "@/lib/mail";
import { json } from "@/lib/http";
import { authMode, currentUser } from "@/lib/session";
import { signupOpen } from "@/lib/auth-flow";

export const dynamic = "force-dynamic";

/** Who is signed in, and which sign-in features this site has. */
export async function GET() {
  const mode = authMode();
  return json({
    mode,
    user: await currentUser(),
    signup: mode === "accounts" && signupOpen(),
    reset: mode === "accounts" && mailEnabled(),
  });
}
