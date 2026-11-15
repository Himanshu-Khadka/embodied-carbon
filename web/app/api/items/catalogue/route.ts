import { engine, fail } from "@/lib/engine";
import { userFromRequest } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Materials a list row can use (with their EPD) and the templates. */
export async function GET(req: Request) {
  if (!(await userFromRequest(req))) return fail(401, "sign in first");
  return engine("/api/items/catalogue");
}
