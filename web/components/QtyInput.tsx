"use client";

import type { BoqRow } from "@/lib/types";
import { fromShown, shownUnit, toShown } from "@/lib/units";
import { CommitInput } from "./CommitInput";

/** Editable quantity in the unit people buy (m² of board, m of pipe); stored in engine units. */
export function QtyInput({ row, qty, onCommit }: { row: BoqRow; qty: number; onCommit: (engineQty: string) => void }) {
  const u = shownUnit(row);
  return (
    <>
      <CommitInput
        value={+toShown(row, qty).toFixed(2)}
        className={`qty${qty !== row.qty ? " edited" : ""}`}
        label={`Quantity of ${row.item} in ${u.unit}`}
        onCommit={(v) => {
          const n = parseFloat(v);
          if (!isNaN(n)) onCommit(String(fromShown(row, n)));
        }}
      />{" "}
      <span className="muted unit tip" data-tip={u.detail}>
        {u.unit}
      </span>
    </>
  );
}
