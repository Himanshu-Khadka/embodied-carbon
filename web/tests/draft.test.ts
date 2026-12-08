import { describe, expect, it } from "vitest";
import { clearDraft, type Draft, readDraft, writeDraft } from "@/lib/draft";
import { report } from "./fixture";

/** A localStorage stand-in. */
function store() {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
}

const saved = () => ({ ...report(), project_id: "7" });
const draft = (): Draft => ({
  qty: [10, 25, 12],
  active: { xps: "xps_eps" },
  facts: { jurisdiction: "Vancouver", area: "120", pile: 7, units: "" },
  stages: ["A1-A3", "A4"],
  walls: { "Main-0": 9.5 },
  picks: {},
  piles: { P1: { length_m: 8 } },
  confirmed: ["window_frame"],
});

describe("edits kept on this device", () => {
  it("gives back the edits made to a saved project", () => {
    const s = store();
    writeDraft(s, saved(), draft());
    expect(readDraft(s, saved())).toEqual(draft());
  });

  it("still reads edits kept before confirmations existed", () => {
    const s = store();
    const old: Partial<Draft> = draft();
    delete old.confirmed;
    s.setItem("cl-draft:7:v" + saved().version, JSON.stringify(old));
    expect(readDraft(s, saved())).toEqual({ ...old, confirmed: [] });
  });

  it("keeps each project's edits apart", () => {
    const s = store();
    writeDraft(s, saved(), draft());
    expect(readDraft(s, { ...saved(), project_id: "8" })).toBeNull();
  });

  it("keeps nothing for a report that is not a saved project", () => {
    const s = store();
    writeDraft(s, report(), draft());
    expect(s.kept.size).toBe(0);
    expect(readDraft(s, report())).toBeNull();
  });

  it("drops edits that no longer fit the report (it was read again, or the store is damaged)", () => {
    const s = store();
    writeDraft(s, saved(), draft());
    expect(readDraft(s, { ...saved(), version: 99 })).toBeNull(); // another engine version: rows may differ
    expect(readDraft(s, { ...saved(), boq: saved().boq.slice(0, 2) })).toBeNull(); // not one quantity per row
    s.kept.set([...s.kept.keys()][0], "{not json");
    expect(readDraft(s, saved())).toBeNull();
  });

  it("forgets the edits when asked to start over", () => {
    const s = store();
    writeDraft(s, saved(), draft());
    clearDraft(s, saved());
    expect(readDraft(s, saved())).toBeNull();
  });
});
