"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { type Find, findUrl, pageImage, pdfAt } from "@/lib/source";
import type { Report } from "@/lib/types";

const Boxes = z.object({ boxes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])) });

/** "Show page" and "Open in PDF" for one page of the drawing set. Nothing when the set is not on file. */
export function PageLinks({ report, page, onPage }: { report: Report; page: number; onPage?: (page: number) => void }) {
  const pdf = pdfAt(report, page);
  if (!pdf) return null;
  return (
    <span className="page-links no-print">
      {onPage && (
        <button className="link" onClick={() => onPage(page)}>
          Show page {page}
        </button>
      )}
      <a className="link" href={pdf} target="_blank" rel="noopener">
        Open in PDF
      </a>
    </span>
  );
}

/** One page of the drawing set in the drawings panel, where a number in the report came from. */
export function SourcePage({ report: R, page, find, onBack, onClose }: { report: Report; page: number; find?: Find; onBack?: () => void; onClose: () => void }) {
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  const [zoomed, setZoomed] = useState(false);
  // where the row's words are on this page, as fractions of it; null until the engine answers
  const [boxes, setBoxes] = useState<[number, number, number, number][] | null>(null);
  const first = useRef<HTMLElement>(null);
  const src = pageImage(R, page);
  const pdf = pdfAt(R, page);
  const where = find ? findUrl(R, page, find) : null;
  useEffect(() => {
    if (!where) return;
    const gone = new AbortController();
    fetch(where, { signal: gone.signal })
      .then((r) => (r.ok ? r.json() : { boxes: [] }))
      .then((d) => setBoxes(Boxes.safeParse(d).data?.boxes ?? []))
      .catch(() => {}); // no boxes: the page still shows
    return () => gone.abort();
  }, [where]);
  // a zoomed page is far bigger than the panel: bring the first box into view
  useEffect(() => {
    if (zoomed && state === "shown") first.current?.scrollIntoView({ block: "center", inline: "center" });
  }, [zoomed, state, boxes]);
  if (!src || !pdf) return null;
  const sheet = R.sheets.find((s) => s.page === page);
  const name = sheet ? `${sheet.sheet_no} ${sheet.title}`.trim() : "Drawing set";
  return (
    <aside className="drawings no-print" aria-label="Drawing page">
      <div className="dp-head">
        <h2>Page {page}</h2>
        {onBack && (
          <button className="link" onClick={onBack}>
            Back to plan
          </button>
        )}
        <button className="link" onClick={onClose}>
          Hide
        </button>
      </div>
      {state === "failed" ? (
        <p className="error" role="alert">
          This page could not be shown. Open the PDF instead, or read the drawing set again.
        </p>
      ) : (
        // focusable so the arrow keys scroll the zoomed page
        <div className={`page-shot${zoomed ? " zoomed" : ""}`} tabIndex={0} role="group" aria-label={`${name}, PDF page ${page}`} aria-busy={state === "loading"}>
          {state === "loading" && <p className="muted small">Opening page {page}…</p>}
          <span className="page-sheet">
            {/* eslint-disable-next-line @next/next/no-img-element -- a page rendered by the engine. Clicking zooms; the Zoom button below does the same for keyboards. */}
            <img src={src} alt={`${name}, PDF page ${page}`} onLoad={() => setState("shown")} onError={() => setState("failed")} onClick={() => setZoomed(!zoomed)} />
            {state === "shown" &&
              boxes?.map(([x0, y0, x1, y1], i) => (
                <i key={i} ref={i === 0 ? first : undefined} className="page-mark" style={{ left: `${100 * x0}%`, top: `${100 * y0}%`, width: `${100 * (x1 - x0)}%`, height: `${100 * (y1 - y0)}%` }} />
              ))}
          </span>
        </div>
      )}
      <p className="source page-foot">
        <span>
          {name}, PDF page {page}.
          {boxes && (boxes.length ? ` ${boxes.length} place${boxes.length > 1 ? "s" : ""} marked.` : " The row's words are not written on this page.")}
        </span>
        {state === "shown" && (
          <button className="link" aria-pressed={zoomed} onClick={() => setZoomed(!zoomed)}>
            {zoomed ? "Fit to panel" : "Zoom in"}
          </button>
        )}
        <a className="link" href={pdf} target="_blank" rel="noopener">
          Open in PDF
        </a>
      </p>
    </aside>
  );
}
