import { detailOf, estimate } from "./estimate";
import { fetchPdf, PdfError } from "./fetchpdf";

// A small MCP server (Model Context Protocol, JSON-RPC 2.0) so Claude and other
// AI tools can call Carbon Ledger as a tool. Stateless: every request stands alone.

export const SERVER = { name: "carbon-ledger", version: "1.0.0" };
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export const METHOD = `Carbon Ledger reads a residential PDF drawing set and estimates embodied carbon, life cycle modules A1-A3 (cradle to gate), for the whole building, in kg CO2e.
How: walls, roofs, slabs and openings are measured from the vector lines on the plans; assembly build-ups and schedules are read from the sheets; each material is multiplied by an EPD or industry-average factor. AI (Claude) is asked only where the drawing rules leave a gap and never measures.
Every row says whether it was measured, inferred or assumed, and which sheet and page it came from. assumed_share is the part of the total resting on typical values. gaps lists what could not be read.
Screw piles are split into types (by the pile schedule, or by the loads on the foundation plan in 50 kN bands). Each type has its own pipe, length and helices; sizes the drawings leave to the pile supplier are marked assumed and can be set with the piles input.
Not counted: A4-A5 (transport, construction), B (use), C (end of life), D, operational energy, thin membranes and finishes.
Typical results: published Canadian A1-A3 values for houses are about 100-300 kg CO2e per m2.
Use the numbers as a design-stage estimate, not a certified LCA.`;

export const TOOLS = [
  {
    name: "estimate_embodied_carbon",
    title: "Estimate embodied carbon from drawings",
    description:
      "Read a residential PDF drawing set (architectural/structural sheets) and estimate its A1-A3 embodied carbon in kg CO2e, " +
      "with a split by building element, floor and material, the share that rests on assumed values, and what could not be read. " +
      "Takes 20 s to a few minutes. The PDF must be at a public https link.",
    inputSchema: {
      type: "object",
      properties: {
        pdf_url: { type: "string", description: "Public https link to the PDF drawing set (max 150 MB)." },
        detail: {
          type: "string",
          enum: ["summary", "rows"],
          description: "summary (default): headline numbers. rows: also every bill-of-quantities row with sheet and page.",
        },
        profile: {
          type: "object",
          description: "Optional builder profile: the products this builder always uses where the drawings leave a choice.",
        },
        piles: {
          type: "object",
          description:
            'Optional screw pile sizes, e.g. {"all": {"length_m": 7.5}, "P2": {"od_mm": 273.1, "wall_mm": 9.27, "helices": 2}}. ' +
            "Keys: all or a pile type from a previous result (P1, P2...); sizes: od_mm, wall_mm, length_m, helices, helix_mm, helix_t_mm. These win over the drawings.",
        },
      },
      required: ["pdf_url"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "explain_method",
    title: "How Carbon Ledger estimates",
    description: "What the estimate covers, how quantities are read, and what is left out. Use it to explain or caveat a result.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type Fetcher = (url: string) => Promise<File>;

const reply = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const error = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError } : {}) });

async function callTool(name: unknown, args: Record<string, unknown>, getPdf: Fetcher) {
  if (name === "explain_method") return text(METHOD);
  if (name !== "estimate_embodied_carbon") return null;
  if (typeof args.pdf_url !== "string") return text("pdf_url is required: a public https link to the PDF drawing set.", true);
  try {
    const file = await getPdf(args.pdf_url);
    const result = await estimate(file, { detail: detailOf(args.detail) === "rows" ? "rows" : "summary", profile: args.profile, piles: args.piles });
    return { ...text(JSON.stringify(result)), structuredContent: result };
  } catch (e) {
    return text(e instanceof PdfError ? e.message : "something went wrong reading this set", true);
  }
}

/** Answer one JSON-RPC message; null for notifications (no reply). */
export async function handleRpc(msg: Rpc, getPdf: Fetcher = (u) => fetchPdf(u)): Promise<object | null> {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(msg?.id, -32600, "not a JSON-RPC 2.0 request");
  const { id, method, params = {} } = msg;
  if (id === undefined) return null; // notifications/initialized and friends
  switch (method) {
    case "initialize": {
      const asked = String(params.protocolVersion ?? "");
      return reply(id, {
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: "Use estimate_embodied_carbon with a public link to a PDF drawing set. Use explain_method for scope and caveats.",
      });
    }
    case "ping":
      return reply(id, {});
    case "tools/list":
      return reply(id, { tools: TOOLS });
    case "tools/call": {
      const out = await callTool(params.name, (params.arguments as Record<string, unknown>) ?? {}, getPdf);
      return out ? reply(id, out) : error(id, -32602, `unknown tool ${String(params.name)}`);
    }
    default:
      return error(id, -32601, `method ${method} not found`);
  }
}
