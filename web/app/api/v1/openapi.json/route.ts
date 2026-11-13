import { openapi, origin } from "@/lib/api/openapi";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return Response.json(openapi(origin(req)), { headers: { "access-control-allow-origin": "*" } });
}
