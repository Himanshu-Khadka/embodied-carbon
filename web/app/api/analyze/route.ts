import { engine, fail } from "@/lib/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_BYTES = 150 * 1024 * 1024; // full drawing sets run 20-80 MB

export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(400, "upload a PDF drawing set");
  }
  const file = form.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".pdf"))
    return fail(400, "upload a PDF drawing set");
  if (file.size > MAX_BYTES) return fail(413, "this PDF is over 150 MB; split the set and try again");
  const head = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer());
  if (head !== "%PDF-") return fail(422, "could not read this drawing set: the file is not a PDF");

  const body = new FormData();
  body.append("file", file, file.name);
  return engine("/api/takeoff", { method: "POST", body }); // engine route name
}
