"use client";

import { fmt } from "@/lib/format";

export interface Stop {
  label: string;
  kg: number;
  parts: { key: string; label: string; kg: number; color: string }[]; // bottom to top
}

interface Props {
  stops: Stop[];
  value: number;
  onChange: (i: number) => void;
  active?: string; // lit element key
  onHover: (key: string | null) => void;
}

/** One column per storey, stacked by building element, with a range slider under it. */
export function FloorSlider({ stops, value, onChange, active, onHover }: Props) {
  const n = stops.length;
  const max = Math.max(...stops.slice(1).map((s) => s.kg), 1);
  return (
    <div className="floors">
      <div className="floor-cols" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {stops.map((s, i) => (
          <button key={s.label} className={`floor-col${i === value ? " on" : ""}`} onClick={() => onChange(i)} aria-pressed={i === value}>
            <span className="floor-kg num">{fmt(s.kg)}</span>
            <span className="floor-stack" aria-hidden>
              {s.parts.map((p) => (
                <i
                  key={p.key}
                  className={active && active !== p.key ? "dim" : ""}
                  // the whole-house column is drawn to its own scale, storeys to a shared one
                  style={{ height: `${(100 * p.kg) / (i === 0 ? s.kg || 1 : max)}%`, background: p.color }}
                  onPointerEnter={() => onHover(p.key)}
                  onPointerLeave={() => onHover(null)}
                />
              ))}
            </span>
            <span className="floor-label">{s.label}</span>
          </button>
        ))}
      </div>
      <input
        type="range"
        min={0}
        max={n - 1}
        step={1}
        value={value}
        aria-label="Floor"
        aria-valuetext={`${stops[value].label}, ${fmt(stops[value].kg)} kgCO2e`}
        onChange={(e) => onChange(+e.target.value)}
        style={{ width: `${(100 * (n - 1)) / n}%`, marginLeft: `${50 / n}%` }}
      />
    </div>
  );
}
