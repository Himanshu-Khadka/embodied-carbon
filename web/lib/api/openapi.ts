// OpenAPI 3.1 description of the public API, for ChatGPT actions, Postman, code generators.

/** The site's public address, also behind the host's proxy. */
export function origin(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto.split(",")[0]}://${host.split(",")[0]}`;
}

const err = { $ref: "#/components/responses/Error" };

export function openapi(server: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "Carbon Ledger API",
      version: "1.0.0",
      description:
        "Estimate A1-A3 (cradle to gate) embodied carbon for a residential PDF drawing set. " +
        "Quantities are measured from the drawings and traced to sheet and page; anything assumed is labelled.",
    },
    servers: [{ url: server }],
    security: [{ apiKey: [] }],
    paths: {
      "/api/v1/estimate": {
        post: {
          operationId: "estimateEmbodiedCarbon",
          summary: "Estimate embodied carbon for a PDF drawing set",
          description: "Upload the PDF, or send a public https link to it. Takes 20 s to a few minutes.",
          parameters: [
            { name: "detail", in: "query", schema: { $ref: "#/components/schemas/Detail" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["pdf_url"],
                  properties: {
                    pdf_url: { type: "string", format: "uri", description: "Public https link to the PDF (max 150 MB)." },
                    detail: { $ref: "#/components/schemas/Detail" },
                    profile: { type: "object", description: "Builder profile: products used where the drawings leave a choice." },
                    piles: { $ref: "#/components/schemas/PileSizes" },
                  },
                },
              },
              "multipart/form-data": {
                schema: {
                  type: "object",
                  required: ["file"],
                  properties: {
                    file: { type: "string", format: "binary" },
                    detail: { $ref: "#/components/schemas/Detail" },
                    profile: { type: "string", description: "Builder profile as JSON text." },
                    piles: { type: "string", description: "PileSizes as JSON text." },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "The estimate", content: { "application/json": { schema: { $ref: "#/components/schemas/Estimate" } } } },
            "400": err, "401": err, "413": err, "422": err, "429": err, "502": err, "503": err,
          },
        },
      },
      "/api/v1/materials": {
        post: {
          operationId: "estimateMaterialList",
          summary: "Estimate embodied carbon for a material list (no drawings)",
          description:
            "For anything that is not a house drawing set: a deck, slab, fence, garage, addition, renovation or small commercial job. " +
            "Each item names a material (key from the catalogue, or free text like '2x6 lumber' or '25 MPa concrete'), a quantity and a unit. " +
            "Items that can't be matched or converted come back under gaps; nothing is guessed silently. Items with existing=true are kept, not counted.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["items"],
                  properties: {
                    name: { type: "string" },
                    floor_area_m2: { type: "number", description: "For kgCO2e per m2; leave out for a deck or fence." },
                    detail: { $ref: "#/components/schemas/Detail" },
                    items: {
                      type: "array",
                      maxItems: 500,
                      items: {
                        type: "object",
                        required: ["qty", "unit"],
                        properties: {
                          description: { type: "string", example: "2x6 SPF joists" },
                          material: { type: "string", description: "Material key; when left out the description is matched." },
                          qty: { type: "number" },
                          unit: { type: "string", example: "m", description: "m3, m2, m, kg, t, ft3, yd3, ft2, ft, lb, board feet" },
                          thickness_mm: { type: "number", description: "For an area of boards, slabs or insulation." },
                          r_value: { type: "number", description: "Imperial R-value, for an area of insulation." },
                          rsi: { type: "number" },
                          strength_mpa: { type: "number", description: "Concrete strength." },
                          group: { type: "string", example: "Deck" },
                          existing: { type: "boolean", description: "Kept in a renovation: listed apart, not counted." },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "The estimate", content: { "application/json": { schema: { $ref: "#/components/schemas/Estimate" } } } },
            "400": err, "401": err, "429": err, "502": err, "503": err,
          },
        },
      },
      "/api/v1/me": {
        get: {
          operationId: "checkKey",
          summary: "Check an API key",
          responses: {
            "200": {
              description: "Who the key belongs to",
              content: { "application/json": { schema: { type: "object", properties: { user: { type: "string" }, key_id: { type: "string" }, estimates_per_hour: { type: "integer" } } } } },
            },
            "401": err,
          },
        },
      },
    },
    components: {
      securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "API key from the site's API page (starts cl_)." } },
      responses: {
        Error: { description: "What went wrong", content: { "application/json": { schema: { type: "object", properties: { detail: { type: "string" } } } } } },
      },
      schemas: {
        Detail: {
          type: "string",
          enum: ["summary", "rows", "full"],
          default: "summary",
          description: "summary: headline numbers. rows: plus every bill-of-quantities row. full: the engine's whole report, plan pictures included (large).",
        },
        PileSizes: {
          type: "object",
          description: 'Screw pile sizes to use; they win over the drawings. Keys: "all" or a pile type (P1, P2... from screw_piles in a result).',
          additionalProperties: {
            type: "object",
            properties: {
              od_mm: { type: "number" }, wall_mm: { type: "number" }, length_m: { type: "number" },
              helices: { type: "integer" }, helix_mm: { type: "number" }, helix_t_mm: { type: "number" },
            },
          },
          example: { all: { length_m: 7.5 }, P2: { od_mm: 273.1, wall_mm: 9.27, helices: 2 } },
        },
        Estimate: {
          type: "object",
          properties: {
            name: { type: "string" },
            scope: { type: "string", example: "A1-A3 (cradle to gate), whole building" },
            total_kgco2e: { type: "number" },
            floor_area_m2: { type: "number" },
            kgco2e_per_m2: { type: ["number", "null"] },
            range_kgco2e: { type: ["object", "null"], properties: { low: { type: "number" }, high: { type: "number" } } },
            assumed_share: { type: "number", description: "0-1: part of the total resting on typical values, not the drawings." },
            by_element: { type: "object", additionalProperties: { type: "number" } },
            by_floor: { type: ["object", "null"], additionalProperties: { type: "number" } },
            top_materials: { type: "array", items: { type: "object", properties: { material: { type: "string" }, kgco2e: { type: "number" }, share: { type: "number" } } } },
            screw_piles: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  type: { type: "string" }, label: { type: "string" }, count: { type: "integer" }, load_kN: { type: ["number", "null"] },
                  pipe_mm: { type: "string" }, length_m: { type: "number" }, helices: { type: "integer" }, helix_mm: { type: "number" },
                  steel_kg_each: { type: "number" }, kgco2e: { type: ["number", "null"] },
                  assumed: { type: "array", items: { type: "string" }, description: "Sizes not on the drawings." },
                },
              },
            },
            gaps: { type: "array", items: { type: "object", properties: { missing: { type: "string" }, reason: { type: "string" }, action: { type: "string" } } } },
            not_counted: { type: "array", items: { type: "string" } },
            read_by: { type: "string" },
            engine_version: { type: "integer" },
            ai_cost_usd: { type: "number" },
            rows: {
              type: "array",
              description: "Only with detail=rows.",
              items: {
                type: "object",
                properties: {
                  element: { type: "string" }, item: { type: "string" }, material: { type: "string" },
                  qty: { type: "number" }, unit: { type: "string" }, kgco2e: { type: "number" },
                  status: { type: "string", enum: ["measured", "inferred", "assumed"] },
                  floor: { type: ["string", "null"] }, sheets: { type: ["string", "null"] },
                  pages: { type: "array", items: { type: "integer" } }, factor: { type: ["string", "null"] },
                },
              },
            },
          },
        },
      },
    },
  };
}
