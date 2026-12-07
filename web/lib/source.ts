// Source links: from a number in the report to the page of the drawing set it came from.
// `drawing` is set by the server when the PDF is on file (app/api/source).

type Kept = { drawing?: string };

/** The PDF itself, opened at a page by the browser's own viewer. Null when the set was not kept. */
export const pdfAt = (r: Kept, page?: number): string | null => (r.drawing ? `${r.drawing}/pdf${page ? `#page=${page}` : ""}` : null);

/** One page as a picture, for the drawings panel. */
export const pageImage = (r: Kept, page: number): string | null => (r.drawing ? `${r.drawing}/page/${page}` : null);

/** Pages named in "where it came from" notes such as a pile type's `from` ("page 12"). */
export function pagesNamed(from: Record<string, string | undefined>): number[] {
  const pages = Object.values(from).flatMap((s) => (s?.match(/^page (\d+)$/) ? [Number(s.slice(5))] : []));
  return [...new Set(pages)].sort((a, b) => a - b);
}
