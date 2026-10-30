"use client";

import { useEffect, useState } from "react";
import type { Engine } from "@/lib/types";
import type { Stage } from "./Start";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// The engine answers once, at the end. These are the steps it runs, in order, with the
// second each one usually starts on a 40-sheet set; the last step stays open until the answer comes.
const STEPS: [number, string][] = [
  [0, "Finding the sheets"],
  [3, "Measuring walls and floors"],
  [10, "Reading wall, floor and roof build-ups"],
  [18, "Pricing each material with its EPD"],
  [25, "Building the report"],
];
const AI_STEPS: [number, string][] = [
  [0, "Finding the sheets"],
  [3, "Measuring walls and floors"],
  [10, "Reading wall, floor and roof build-ups"],
  [16, "Asking AI to check the schedules"],
  [40, "Pricing each material with its EPD"],
  [48, "Building the report"],
];

export function Loading({ stage, engine }: { stage: Stage; engine: Engine }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  if (stage.kind !== "uploading" && stage.kind !== "reading") return null;

  const uploading = stage.kind === "uploading";
  const secs = stage.kind === "reading" ? (now - stage.since) / 1000 : 0;
  const steps = engine === "api" ? AI_STEPS : STEPS;
  const current = uploading ? -1 : steps.reduce((k, [t], i) => (secs >= t ? i : k), 0);

  return (
    <div className="loading" aria-live="polite" aria-busy="true">
      <p className="eyebrow">Embodied carbon report</p>
      <h1>{stage.file.replace(/\.pdf$/i, "").replace(/_/g, " ")}</h1>

      <ol className="load-steps">
        <li className={uploading ? "now" : "done"}>
          <span className="mark" aria-hidden />
          <span>{uploading ? `Uploading ${Math.round(stage.fraction * 100)}%` : "Uploaded"}</span>
          {stage.size > 50_000 && <span className="muted">{mb(stage.size)}</span>}
          {uploading && (
            <span className="progress">
              <span style={{ width: `${stage.fraction * 100}%` }} />
            </span>
          )}
        </li>
        {steps.map(([, label], i) => (
          <li key={label} className={i < current ? "done" : i === current ? "now" : ""}>
            <span className="mark" aria-hidden />
            <span>{label}</span>
          </li>
        ))}
      </ol>
      {secs > 75 && <p className="muted small">Large sets take a few minutes. Keep this tab open.</p>}

      {/* the report's shape, so the page doesn't jump when it lands */}
      <div className="ghost" aria-hidden>
        <div className="ghost-facts">
          {Array.from({ length: 8 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
        <div className="ghost-charts">
          <b />
          <b />
        </div>
        {Array.from({ length: 6 }, (_, i) => (
          <i key={i} className="ghost-row" />
        ))}
      </div>
    </div>
  );
}
