import { authorize } from "@/lib/api/guard";
import { handleRpc } from "@/lib/api/mcp";
import { takeSlot, perHour } from "@/lib/api/limit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Remote MCP endpoint (Streamable HTTP, stateless, JSON answers).
// Connect with the API key as a bearer token, e.g.
//   claude mcp add --transport http carbon-ledger https://<site>/api/mcp --header "Authorization: Bearer cl_..."

const noStore = { "cache-control": "no-store" };

export async function POST(req: Request) {
  const caller = await authorize(req);
  if (caller instanceof Response) return caller;
  const body = await req.json().catch(() => undefined);
  if (body === undefined)
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, { status: 400, headers: noStore });

  const msgs = Array.isArray(body) ? body : [body];
  const out: object[] = [];
  for (const m of msgs) {
    if (m?.method === "tools/call" && m?.params?.name === "estimate_embodied_carbon") {
      const wait = takeSlot(caller.keyId);
      if (wait) {
        out.push({ jsonrpc: "2.0", id: m.id ?? null, result: { content: [{ type: "text", text: `Limit is ${perHour()} estimates an hour; try again in ${wait} s.` }], isError: true } });
        continue;
      }
    }
    const r = await handleRpc(m);
    if (r) out.push(r);
  }
  if (!out.length) return new Response(null, { status: 202, headers: noStore });
  return Response.json(Array.isArray(body) ? out : out[0], { headers: noStore });
}

// No server-to-client stream and no sessions.
export async function GET() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}

export async function DELETE() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
