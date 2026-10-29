import { fmt } from "@/lib/format";
import type { Plan } from "@/lib/types";

export function PlanView({ plan, setName }: { plan: Plan; setName: string }) {
  const pts = plan.outline.map(([x, y]) => `${x},${y}`).join(" ");
  const design = setName.replace(/_Drawings.*$/, "").replace(/_/g, " ");
  // CMHC catalogue sets are named like AB_ADU_01; their licence asks for this line
  const cmhc = /^(AB|BC|SK|MB|ON|QC|NB|NS|PE|NL|YT|NT|NU)_/.test(setName);
  return (
    <>
      <div className="viewer">
        {/* eslint-disable-next-line @next/next/no-img-element -- data: URL from the engine */}
        <img src={plan.image} alt={`${plan.title}, with the measured outline and walls drawn on top`} />
        <svg viewBox={`0 0 ${plan.width} ${plan.height}`} preserveAspectRatio="none" aria-hidden>
          <polygon points={pts} fill="none" style={{ stroke: "var(--color-accent)" }} strokeWidth={6} />
          <g style={{ stroke: "var(--color-danger)" }} strokeWidth={4}>
            {plan.faces.map(([x1, y1, x2, y2], i) => (
              <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />
            ))}
          </g>
        </svg>
      </div>
      <div className="plan-legend">
        <span>
          <i style={{ background: "var(--color-accent)" }} />
          Outside face: <span className="num">{fmt(plan.perimeter_m, 1)}</span> m around, <span className="num">{fmt(plan.floor_area_m2, 1)}</span> m²
        </span>
        <span>
          <i style={{ background: "var(--color-danger)" }} />
          Interior walls: <span className="num">{fmt(plan.interior_m, 1)}</span> m
        </span>
        <span>
          Wall height <span className="num">{fmt(plan.height_m, 2)}</span> m ({plan.height_source})
        </span>
      </div>
      <p className="source">
        {plan.title}.{" "}
        {cmhc ? `Source: Canada Mortgage and Housing Corporation (CMHC), Housing Design Catalogue: ${design}.` : "From the uploaded drawing set."}
      </p>
    </>
  );
}
