import { engine } from "@/lib/engine";
import type { Report } from "@/lib/types";
import { MAX_BYTES, PdfError } from "./fetchpdf";
import { rowsOf, summarize } from "./summary";

/** summary: headline numbers; rows: plus every BoQ row; full: the engine's whole report (plan pictures too, large). */
export type Detail = "summary" | "rows" | "full";

export function detailOf(v: unknown): Detail {
  return v === "full" || v === "rows" ? v : "summary";
}

/** Check a drawing set and run it through the engine. Throws PdfError with an HTTP status. */
export async function estimate(file: File, opts: { detail?: Detail; profile?: unknown } = {}) {
  if (file.size > MAX_BYTES) throw new PdfError(413, "this PDF is over 150 MB; split the set and try again");
  const head = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer());
  if (head !== "%PDF-") throw new PdfError(422, "could not read this drawing set: the file is not a PDF");

  let query = "";
  if (opts.profile != null && opts.profile !== "") {
    const json = typeof opts.profile === "string" ? opts.profile : JSON.stringify(opts.profile);
    if (json.length > 8000) throw new PdfError(400, "profile is too long");
    query = `?profile=${encodeURIComponent(json)}`;
  }
  const body = new FormData();
  body.append("file", file, file.name);
  const res = await engine(`/api/takeoff${query}`, { method: "POST", body });
  const data = await res.json().catch(() => ({ detail: `the engine answered ${res.status}` }));
  if (!res.ok) throw new PdfError(res.status, data.detail ?? `the engine answered ${res.status}`);
  const report = data as Report;
  if (opts.detail === "full") return report;
  return opts.detail === "rows" ? { ...summarize(report), rows: rowsOf(report) } : summarize(report);
}
