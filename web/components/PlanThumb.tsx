import { fmt } from "@/lib/format";
import { tidy } from "@/lib/text";
import type { Plan } from "@/lib/types";

/** The measured floor as a line drawing: outside face and interior walls, cropped to the building. */
export function PlanThumb({ plan }: { plan: Plan }) {
  const xs = plan.outline.map(([x]) => x);
  const ys = plan.outline.map(([, y]) => y);
  if (xs.length < 3) return null;
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = 0.06 * Math.max(x1 - x0, y1 - y0);
  const box = `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`;
  return (
    <figure className="thumb">
      <svg viewBox={box} role="img" aria-label={`Measured outline of the ${plan.floor.toLowerCase()} floor`}>
        <polygon className="thumb-outline" points={plan.outline.map(([x, y]) => `${x},${y}`).join(" ")} vectorEffect="non-scaling-stroke" />
        <g className="thumb-walls">
          {plan.faces.map(([a, b, c, d], i) => (
            <line key={i} x1={a} y1={b} x2={c} y2={d} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
      </svg>
      <figcaption>
        {tidy(plan.floor)} floor as measured: <span className="num">{fmt(plan.floor_area_m2, 1)}</span> m²,{" "}
        <span className="num">{fmt(plan.perimeter_m, 1)}</span> m around
      </figcaption>
    </figure>
  );
}
