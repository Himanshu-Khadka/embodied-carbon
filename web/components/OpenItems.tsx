"use client";

import type { Open } from "@/lib/confirm";
import { fmt } from "@/lib/format";
import { note, tidy } from "@/lib/text";
import type { Report } from "@/lib/types";
import type { Choice, Picks } from "@/lib/walls";
import { Sign } from "./Sign";

// What the drawing set leaves open, for the builder to confirm or change.
// A confirmed value is the builder's own, so it no longer counts as assumed.

interface Props {
  report: Report;
  items: Open[];
  total: number;
  choices: Map<number, Choice>;
  picks: Picks;
  confirmed: string[];
  onPick: (keys: string[], name: string | undefined) => void; // the same product for every layer the line covers
  onConfirm: (key: string, on: boolean) => void;
  onPiles: () => void; // show the pile sizes table
  onRows: (rows: number[]) => void; // show these rows in the materials table
}

export function OpenItems({ report: R, items, total, choices, picks, confirmed, onPick, onConfirm, onPiles, onRows }: Props) {
  if (!items.length) return null;
  const left = items.filter((o) => !o.done);
  return (
    <section className="open-items no-print" id="open">
      <h2>
        Not on the drawings
        <span className="count">{left.length ? `${left.length} to confirm` : "all confirmed"}</span>
      </h2>
      <p className="muted small">
        The drawing set does not give these, so the value shown was used. Confirm each one, or change it to what you build. What you confirm counts as yours, not as assumed.
      </p>
      <table className="plain">
        <thead>
          <tr>
            <th>Left open by the drawings</th>
            <th className="r">kgCO₂e</th>
            <th className="r">Share</th>
            <th>Your answer</th>
          </tr>
        </thead>
        <tbody>
          {items.map((o) => {
            const first = R.boq[o.rows[0]];
            const open = o.rows.flatMap((i) => choices.get(i) ?? []);
            const choice = open[0];
            const keys = [...new Set(open.map((c) => c.key))];
            const isPile = first.pile_type != null;
            return (
              <tr key={o.key} className={o.done ? "off" : ""}>
                <td>
                  <Sign kind={o.done ? "confirmed" : "assumed"} /> {note(o.question)}
                  <span className="muted small block">
                    <button className="link" onClick={() => onRows(o.rows)}>
                      {tidy(first.item)}
                      {o.rows.length > 1 && ` and ${o.rows.length - 1} more`}
                    </button>
                    {o.used && ` · used: ${o.used}`}
                  </span>
                </td>
                <td className="r num">{fmt(o.kg)}</td>
                <td className="r num">{fmt((100 * o.kg) / (total || 1), 1)}%</td>
                <td className="nowrap">
                  {choice && !isPile && (
                    <select className="inline" aria-label={`Product for ${tidy(first.item)}`} value={picks[choice.key] ?? ""} onChange={(e) => onPick(keys, e.target.value || undefined)}>
                      <option value="">As assumed</option>
                      {choice.options.map((x) => (
                        <option key={x.name} value={x.name}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {isPile && (
                    <button className="link" onClick={onPiles}>
                      Change sizes
                    </button>
                  )}{" "}
                  {confirmed.includes(o.key) ? (
                    <>
                      <span className="answered">
                        <Sign kind="confirmed" /> Confirmed
                      </span>{" "}
                      <button className="link" onClick={() => onConfirm(o.key, false)}>
                        Undo
                      </button>
                    </>
                  ) : o.done ? (
                    <span className="answered">
                      <Sign kind="confirmed" /> Answered
                    </span>
                  ) : (
                    <button className="btn confirm" onClick={() => onConfirm(o.key, true)}>
                      <Sign kind="confirmed" /> Confirm
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
