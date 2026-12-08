// Source links: from a number in the report to the page of the drawing set it came from.
// `drawing` is set by the server when the PDF is on file (app/api/source).

type Kept = { drawing?: string };

/** The PDF itself, opened at a page by the browser's own viewer. Null when the set was not kept. */
export const pdfAt = (r: Kept, page?: number): string | null => (r.drawing ? `${r.drawing}/pdf${page ? `#page=${page}` : ""}` : null);

/** One page as a picture, for the drawings panel. */
export const pageImage = (r: Kept, page: number): string | null => (r.drawing ? `${r.drawing}/page/${page}` : null);

/** The words of a report row to look for on a page: as drawn, and its tag (W2, WB01) when those are not there. */
export interface Find {
  q: string;
  tag: string;
}

/** What to box on the page for a row: its item as drawn, and its type code. */
export function findFor(row: { item: string; assembly: string }): Find {
  const code = row.item.split(" ")[0];
  // an opening row starts with its own code ("WB01 WINDOW ..."); other rows carry their wall or roof type
  return { q: row.item, tag: /^[A-Z]{1,3}\d+[a-z]?$/.test(code) ? code : row.assembly };
}

/** Where those words are on a page (app/api/source find). */
export const findUrl = (r: Kept, page: number, f: Find): string | null => (r.drawing ? `${r.drawing}/find/${page}?${new URLSearchParams({ q: f.q, tag: f.tag })}` : null);

/** Pages named in "where it came from" notes such as a pile type's `from` ("page 12"). */
export function pagesNamed(from: Record<string, string | undefined>): number[] {
  const pages = Object.values(from).flatMap((s) => (s?.match(/^page (\d+)$/) ? [Number(s.slice(5))] : []));
  return [...new Set(pages)].sort((a, b) => a - b);
}
