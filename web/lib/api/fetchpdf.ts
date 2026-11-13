import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

// Lets an AI tool hand over a link instead of uploading the file.
// Only public https addresses: the server must never be tricked into reading
// its own network (localhost, the VPS, cloud metadata).

export const MAX_BYTES = 150 * 1024 * 1024; // full drawing sets run 20-80 MB
const MAX_REDIRECTS = 3;

export class PdfError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function privateV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return privateV4(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("ff");
}

async function checkUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PdfError(400, "pdf_url is not a valid link");
  }
  if (url.protocol !== "https:") throw new PdfError(400, "pdf_url must start with https://");
  if (url.username || url.password) throw new PdfError(400, "pdf_url must not carry a user name or password");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new PdfError(400, `could not find the server ${host}`);
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new PdfError(400, "pdf_url must be a public address");
  return url;
}

/** Download a PDF drawing set from a public https link. */
export async function fetchPdf(raw: string, fetcher: typeof fetch = fetch): Promise<File> {
  let url = await checkUrl(raw);
  let res: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    res = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(120_000) }).catch(() => {
      throw new PdfError(502, `could not download ${url.hostname}`);
    });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) break;
    url = await checkUrl(new URL(next, url).toString()); // every hop must be public too
    res = null;
  }
  if (!res) throw new PdfError(502, "pdf_url redirects too many times");
  if (!res.ok) throw new PdfError(502, `pdf_url answered ${res.status}`);
  if (Number(res.headers.get("content-length")) > MAX_BYTES) throw new PdfError(413, "this PDF is over 150 MB");

  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  if (!reader) throw new PdfError(502, "pdf_url sent nothing");
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new PdfError(413, "this PDF is over 150 MB");
    }
    parts.push(value);
  }
  const name = decodeURIComponent(url.pathname.split("/").pop() || "drawings.pdf");
  return new File(parts as BlobPart[], name.toLowerCase().endsWith(".pdf") ? name : `${name}.pdf`);
}
