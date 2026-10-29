import { fmt } from "@/lib/format";
import type { Plan } from "@/lib/types";

export function PlanView({ plan, setName }: { plan: Plan; setName: string }) {
  const pts = plan.outline.map(([x, y]) => `${x},${y}`).join(" ");
  const design = setName.replace(/_Drawings.*$/, "").replace(/_/g, " ");
  return (
    <>
      <div className="viewer">
        {/* eslint-disable-next-line @next/next/no-img-element -- data: URL from the engine */}
        <img src={plan.image} alt={plan.title} />
        <svg viewBox={`0 0 ${plan.width} ${plan.height}`} preserveAspectRatio="none">
          <polygon points={pts} fill="rgba(31,157,91,.06)" style={{ stroke: "var(--outline)" }} strokeWidth={6} />
          <g style={{ stroke: "var(--faces)" }} strokeWidth={4}>
            {plan.faces.map(([x1, y1, x2, y2], i) => (
              <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />
            ))}
          </g>
        </svg>
      </div>
      <div className="legend">
        <span>
          <i style={{ background: "var(--outline)" }} />
          Exterior outline: {fmt(plan.perimeter_m, 1)} m around, {fmt(plan.floor_area_m2, 1)} m²
        </span>
        <span>
          <i style={{ background: "var(--faces)" }} />
          Interior wall faces: {fmt(plan.interior_m, 1)} m of wall
        </span>
        <span>
          Height {fmt(plan.height_m, 2)} m ({plan.height_source})
        </span>
      </div>
      <div className="source">
        {plan.title}. Source: Canada Mortgage and Housing Corporation (CMHC), Housing Design Catalogue: {design}.
      </div>
    </>
  );
}
