import { type ApiCaller, apiEnabled, keyFrom, readKey } from "./keys";
import { perHour, takeSlot } from "./limit";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

export const apiError = (status: number, detail: string, headers?: Record<string, string>) => json(status, { detail }, headers);

/** The caller behind a valid API key, or the error to send back. */
export async function authorize(req: Request, opts: { count?: boolean } = {}): Promise<ApiCaller | Response> {
  if (!apiEnabled()) return apiError(503, "the API is not switched on for this site");
  const caller = await readKey(keyFrom(req));
  if (!caller)
    return apiError(401, "send a valid API key: Authorization: Bearer cl_...", {
      "www-authenticate": 'Bearer realm="carbon-ledger"',
    });
  if (opts.count) {
    const wait = takeSlot(caller.keyId);
    if (wait) return apiError(429, `limit is ${perHour()} estimates an hour; try again in ${wait} s`, { "retry-after": String(wait) });
  }
  return caller;
}
