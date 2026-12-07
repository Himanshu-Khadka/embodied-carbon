// Where the reader is, kept in the address bar: a saved project or a sample set.
// So refresh, Back and a shared link all land on the same report.

export type Place = { project?: string; sample?: string };

export function placeOf(search: string): Place {
  const q = new URLSearchParams(search);
  const project = q.get("project") ?? "";
  const sample = q.get("sample") ?? "";
  if (/^\d{1,20}$/.test(project)) return { project };
  if (/^[A-Za-z0-9_-]{1,80}$/.test(sample)) return { sample }; // sample names, as in app/api/samples
  return {};
}

/** Where a signed-out reader is sent: sign in, then back to the page (and report) they asked for. */
export const loginUrl = (pathname: string, search: string): string =>
  pathname + search === "/" ? "/login" : `/login?next=${encodeURIComponent(pathname + search)}`;

export const urlOf = (p: Place): string => (p.project ? `/?project=${p.project}` : p.sample ? `/?sample=${p.sample}` : "/");
