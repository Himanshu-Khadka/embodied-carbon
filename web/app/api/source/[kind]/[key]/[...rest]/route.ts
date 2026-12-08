import { accountUser } from "@/lib/account-route";
import { engine } from "@/lib/engine";
import { problem } from "@/lib/http";
import { drawingSha } from "@/lib/projects";

export const dynamic = "force-dynamic";

// The drawing set behind a report, for its source links:
//   /api/source/project/<id>/pdf        the PDF a saved project was read from (the owner only)
//   /api/source/project/<id>/page/<n>   one page of it as a picture
//   /api/source/project/<id>/find/<n>?q=&tag=   where a row's words (or its tag) are written on that page
//   /api/source/sample/<name>/...       the same for a sample set
// The engine keeps the files; this checks who is asking and what for.

const NAME = /^[A-Za-z0-9_-]{1,80}$/; // sample names, as in app/api/samples
const WHAT = /^(pdf|(page|find)\/[1-9]\d{0,3})$/;

type Ctx = { params: Promise<{ kind: string; key: string; rest: string[] }> };

export async function GET(req: Request, { params }: Ctx) {
  const { kind, key, rest } = await params;
  const what = rest.join("/");
  if (!WHAT.test(what)) return problem(404, "no such drawing");
  let base: string;
  if (kind === "sample" && NAME.test(key)) {
    base = `/api/samples/${key}`;
  } else if (kind === "project") {
    const user = await accountUser();
    if (user instanceof Response) return user;
    const sha = await drawingSha(user.id, key);
    if (!sha) return problem(404, "This project has no drawing set on file. Read the PDF again to link its numbers to their pages.");
    base = `/api/drawings/${sha}`;
  } else return problem(404, "no such drawing");

  const find = what.startsWith("find/");
  const asked = new URL(req.url).searchParams;
  const words = new URLSearchParams({ q: (asked.get("q") ?? "").slice(0, 200), tag: (asked.get("tag") ?? "").slice(0, 40) });
  const res = await engine(`${base}/${what}${find ? `?${words}` : ""}`);
  if (!res.ok) return res; // the engine says which: no such set, or no such page
  return new Response(res.body, {
    headers: {
      // fixed here, never taken from the file: an upload must not be served as a web page
      "content-type": what === "pdf" ? "application/pdf" : find ? "application/json" : "image/png",
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
