import type { z } from "zod";

const NO_STORE = { "cache-control": "private, no-store" };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export const problem = (status: number, detail: string, headers?: Record<string, string>) => json({ detail }, status, headers);

export const tooMany = (wait: number) =>
  problem(429, `Too many tries. Wait ${wait < 120 ? `${wait} seconds` : `${Math.ceil(wait / 60)} minutes`} and try again.`, {
    "retry-after": String(wait),
  });

/** The request's JSON body checked against a schema, or a 400 response with the first problem. */
export async function body<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S> | Response> {
  const raw = await req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const first = parsed.error.issues[0];
  return problem(400, first ? `${first.path.join(".") || "body"}: ${first.message}` : "invalid request");
}
