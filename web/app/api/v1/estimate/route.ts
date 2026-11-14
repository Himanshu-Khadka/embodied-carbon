import { type Detail, detailOf, estimate } from "@/lib/api/estimate";
import { fetchPdf, PdfError } from "@/lib/api/fetchpdf";
import { apiError, authorize } from "@/lib/api/guard";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Estimate A1-A3 embodied carbon for a PDF drawing set.
 * Either multipart/form-data with `file` (and optional `profile`, `detail`=summary|rows|full),
 * or JSON {"pdf_url": "https://...", "detail"?: "summary"|"rows"|"full", "profile"?: {...}, "piles"?: {"all": {...}, "P1": {...}}}.
 */
export async function POST(req: Request) {
  const caller = await authorize(req, { count: true });
  if (caller instanceof Response) return caller;

  const query = new URL(req.url).searchParams;
  let detail: Detail = detailOf(query.get("detail"));
  let profile: unknown = query.get("profile") ?? undefined;
  let piles: unknown = query.get("piles") ?? undefined;
  try {
    let file: File;
    if ((req.headers.get("content-type") ?? "").includes("application/json")) {
      const body = await req.json().catch(() => null);
      if (!body || typeof body.pdf_url !== "string") return apiError(400, "send {\"pdf_url\": \"https://...\"} or upload the PDF as form field file");
      if (body.detail != null) detail = detailOf(body.detail);
      if (body.profile != null) profile = body.profile;
      if (body.piles != null) piles = body.piles;
      file = await fetchPdf(body.pdf_url);
    } else {
      const form = await req.formData().catch(() => null);
      const f = form?.get("file");
      if (!(f instanceof File)) return apiError(400, "upload the PDF as form field file, or send JSON with pdf_url");
      if (form?.get("detail")) detail = detailOf(form.get("detail"));
      const p = form?.get("profile");
      if (typeof p === "string" && p) profile = p;
      const ps = form?.get("piles");
      if (typeof ps === "string" && ps) piles = ps;
      file = f;
    }
    const result = await estimate(file, { detail, profile, piles });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof PdfError) return apiError(e.status, e.message);
    return apiError(500, "something went wrong reading this set");
  }
}
