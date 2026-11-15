// Guard for /api/account/*: the signed-in user in accounts mode, or the response to send.
import { problem } from "@/lib/http";
import { authMode, currentUser, type User } from "@/lib/session";

export async function accountUser(): Promise<User | Response> {
  if (authMode() !== "accounts") return problem(503, "Accounts are not set up on this site.");
  return (await currentUser()) ?? problem(401, "sign in first");
}
