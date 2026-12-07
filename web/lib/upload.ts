// POST a file with real upload progress (fetch can't report it).

export function uploadPdf(file: File, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.onabort = () => reject(new DOMException("cancelled", "AbortError"));
    xhr.open("POST", "/api/analyze");
    xhr.responseType = "text";
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.upload.onload = () => onProgress(1);
    xhr.onload = () =>
      resolve(new Response(xhr.response, { status: xhr.status, headers: { "content-type": "application/json" } }));
    xhr.onerror = () => reject(new Error("The upload stopped. Check your connection and try again."));
    const body = new FormData();
    body.append("file", file);
    xhr.send(body);
  });
}
