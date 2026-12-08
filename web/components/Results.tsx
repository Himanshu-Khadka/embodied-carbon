"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { boqCsv, lifeCycle, shownStatus, summarize, swapCost, swapsCost, withFloorArea, withPileLength } from "@/lib/carbon";
import { elementColor, elementIn, elementsFor } from "@/lib/elements";
import { FAMILIES, familyColor, familyOf } from "@/lib/families";
import { floorOf, floorStops, WHOLE } from "@/lib/floors";
import { type Focus, matches, sameFocus } from "@/lib/focus";
import { fmt, money, signed } from "@/lib/format";
import { arrows, note, tidy } from "@/lib/text";
import type { ActiveSwaps, Facts, PileSizes, Report } from "@/lib/types";
import { choices, type Picks, pickRatios, type WallEdits, wallGroups, withWallEdits } from "@/lib/walls";
import { backing, counted, openItems, sheetUse, shares } from "@/lib/confirm";
import { swapPerUnit } from "@/lib/units";
import { CommitInput } from "./CommitInput";
import { clearDraft, deviceStore, type Draft, readDraft, writeDraft } from "@/lib/draft";
import { PileTable } from "./PileTable";
import { PageLinks, SourcePage } from "./SourcePage";
import type { Find } from "@/lib/source";
import { type PileEdits, pileCsv, withPileEdits } from "@/lib/piles";
import { DrawingPanel, type DrawingPick } from "./DrawingPanel";
import { Donut, type Slice } from "./Donut";
import { FinalReport } from "./FinalReport";
import { FloorSlider, type Stop } from "./FloorSlider";
import { MaterialsTable } from "./MaterialsTable";
import { OpenItems } from "./OpenItems";
import { Sign } from "./Sign";
import { PlanThumb } from "./PlanThumb";
import { PlanView } from "./PlanView";
import { StagesTable } from "./StagesTable";
import { TargetsTable } from "./TargetsTable";
import { checkTargets } from "@/lib/targets";
import { dwellings } from "@/lib/dwellings";
import { workbook } from "@/lib/workbook";

import { JURISDICTIONS, type Limit } from "@/lib/prefs";

function sumBy(keys: (i: number) => string, idx: number[], kg: number[]) {
  const out = new Map<string, number>();
  for (const i of idx) out.set(keys(i), (out.get(keys(i)) ?? 0) + kg[i]);
  return out;
}

export function Results({ report: R, jurisdiction = "", limits, countAssumed = false, onStartOver }: { report: Report; jurisdiction?: string; limits?: Limit[]; countAssumed?: boolean; onStartOver?: () => void }) {
  const isList = R.kind === "list"; // a material list: no drawings, no floors, no piles
  // the report as read, and the edits kept from last time on this device (saved projects only, lib/draft.ts)
  const [asRead] = useState<Draft>(() => ({
    qty: R.boq.map((r) => r.qty),
    active: {},
    facts: { jurisdiction, area: "", pile: R.pile_length_m || 6, units: "" },
    stages: ["A1-A3", "A4", "A5"], // up to handover; B4 and C1-C4 are there to tick
    walls: {},
    picks: {},
    piles: {},
    confirmed: [],
  }));
  const [kept] = useState(() => readDraft(deviceStore(), R));
  const [qty, setQty] = useState(() => kept?.qty ?? asRead.qty);
  const [active, setActive] = useState<ActiveSwaps>(kept?.active ?? {});
  const [facts, setFacts] = useState<Facts>(kept?.facts ?? asRead.facts);
  // life cycle stages counted in the whole-life total; A1-A3 always
  const [stagesOn, setStagesOn] = useState<Set<string>>(() => new Set(kept?.stages ?? asRead.stages));
  const [hover, setHover] = useState<Focus | null>(null);
  const [pin, setPin] = useState<Focus | null>(null);
  const [floorTab, setFloorTab] = useState(0);
  const [floorIx, setFloorIx] = useState(0); // 0 = whole house
  const tableRef = useRef<HTMLElement>(null);
  // drawing panel: the plan shown, the wall picked, wall lengths and products the user changed
  // open beside the report on a wide screen; under 1640 px it is a drawer the reader opens (see globals.css)
  const [panel, setPanel] = useState(() => R.plans.length > 0 && (typeof window === "undefined" || window.matchMedia("(min-width: 1640px)").matches));
  const [planIx, setPlanIx] = useState(0);
  const [drawPick, setDrawPick] = useState<DrawingPick | null>(null);
  // page of the set shown in place of the plan, and the row's words to mark on it
  const [sourcePage, setSourcePage] = useState<number | null>(null);
  const [sourceFind, setSourceFind] = useState<Find | undefined>();
  const showPage = (page: number, find?: Find) => {
    setSourcePage(page);
    setSourceFind(find);
    setPanel(true);
  };
  const [wallEdits, setWallEdits] = useState<WallEdits>(kept?.walls ?? {});
  const [picks, setPicks] = useState<Picks>(kept?.picks ?? {});
  const [pileEdits, setPileEdits] = useState<PileEdits>(kept?.piles ?? {});
  const [confirmed, setConfirmed] = useState<string[]>(kept?.confirmed ?? []); // open values the builder confirmed (lib/confirm.ts)
  // keep every edit as it is made; a report with no edits keeps nothing
  useEffect(() => {
    const now: Draft = { qty, active, facts, stages: [...stagesOn], walls: wallEdits, picks, piles: pileEdits, confirmed };
    if (JSON.stringify(now) === JSON.stringify(asRead)) clearDraft(deviceStore(), R);
    else writeDraft(deviceStore(), R, now);
  }, [R, asRead, qty, active, facts, stagesOn, wallEdits, picks, pileEdits, confirmed]);
  const ratios = useMemo(() => pickRatios(R, picks), [R, picks]);
  const sheetRef = useRef<HTMLElement>(null);
  const [sheetBox, setSheetBox] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    // the totals bar sits over the sheet, which moves left when the panel is open
    const el = sheetRef.current;
    if (!el) return;
    const measure = () => {
      const b = el.getBoundingClientRect();
      setSheetBox({ left: b.left + b.width / 2, width: b.width });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [panel]);
  // the totals bar shows once the headline figures scroll away, so every edit and swap
  // shows its effect where you made it
  const headRef = useRef<HTMLDivElement>(null);
  const [headGone, setHeadGone] = useState(false);
  const [ready, setReady] = useState(false); // no highlight on first paint, only on changes
  useEffect(() => setReady(true), []);
  const flash = ready ? "num flash" : "num";
  useEffect(() => {
    const el = headRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setHeadGone(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // who stands behind each row: the drawings, the builder's own answers, or an assumption
  const back = useMemo(() => backing(R, { picks: ratios, piles: pileEdits, confirmed }), [R, ratios, pileEdits, confirmed]);
  // every row at its value, assumed ones too: what the open list and the vouch bar weigh
  const full = useMemo(() => summarize(R, qty, active, false, ratios), [R, qty, active, ratios]);
  // the totals count only what is drawn or answered, unless the reader asks for the assumed values too
  const [assumedIn, setAssumedIn] = useState(countAssumed || R.kind === "list");
  const used = useMemo(() => (assumedIn ? qty : counted(qty, back)), [assumedIn, qty, back]);
  const s = useMemo(() => (assumedIn ? full : summarize(R, used, active, false, ratios)), [R, assumedIn, full, used, active, ratios]);
  const area = +facts.area || R.floor_area_m2;
  const pct = (v: number) => (100 * v) / (full.total || 1); // of everything, counted or left out
  const by = shares(back, full.kg);
  const open = openItems(R, back, full.kg);
  const sheets = sheetUse(R);
  const stages = lifeCycle(R, used, s.total, area); // A1-A3 plus A4-C4, null on old results
  const onStages = stages ? stages.filter((x) => stagesOn.has(x.id)) : [];
  const wholeLife = stages ? onStages.reduce((a, x) => a + x.kg, 0) : null;
  const allStages = stages != null && onStages.length === stages.length;
  const fullLife = stages ? stages.reduce((a, x) => a + x.kg, 0) : null; // every stage, for the cradle-to-grave limit
  const targets = checkTargets(s.total, fullLife, area, limits);
  const homes = dwellings(facts.units, R.name, R.dwellings);
  const toggleStage = (id: string) => {
    const next = new Set(stagesOn);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setStagesOn(next);
  };
  const cost = swapsCost(R, qty, active); // price change of the ticked swaps
  // suggested: swaps that cut this design by 1% or more (and any already ticked); the rest sit behind a link
  const [everySwap, setEverySwap] = useState(false);
  const worthSwaps = R.swaps.filter((sw) => sw.saved_pct >= 0.01 || active[sw.group] === sw.id);
  const shownSwaps = everySwap ? R.swaps : worthSwaps;
  const anySwap = R.swaps.some((sw) => active[sw.group] === sw.id);
  const name = R.name
    .replace(/_Drawings.*$/, "")
    .replace(/_R\d+$/, "")
    .replace(/_/g, " ");
  const focus = hover ?? pin;
  const all = R.boq.map((_, i) => i);

  // floor slider: whole house, then each storey stacked by element
  const storeys = floorStops(R);
  const floorKey = floorIx > 0 ? storeys[floorIx - 1] : undefined;
  const floorName = floorKey === WHOLE ? "Shared" : floorKey;
  const rows = floorKey ? all.filter((i) => floorOf(R, i) === floorKey) : all;
  const allElements = [...elementsFor(R), { id: "other", label: "Other", parts: [] }];
  const stackOf = (idx: number[]) => {
    const by = sumBy((i) => elementIn(R, R.boq[i].category).id, idx, s.kg);
    return allElements
      .filter((e) => (by.get(e.id) ?? 0) > 0)
      .map((e) => ({
        key: e.id,
        label: e.label,
        kg: by.get(e.id)!,
        color: elementColor(e),
      }));
  };
  const stops: Stop[] = [{ label: "Whole house", kg: s.total, parts: stackOf(all) }].concat(
    storeys.map((f) => {
      const idx = all.filter((i) => floorOf(R, i) === f);
      return {
        label: f === WHOLE ? "Shared" : f,
        kg: idx.reduce((a, i) => a + s.kg[i], 0),
        parts: stackOf(idx),
      };
    }),
  );

  // left donut: elements of the chosen floor. right donut: materials of the focused element (or the floor)
  const elementSlices: Slice[] = stackOf(rows).map((p) => ({
    key: p.key,
    label: p.label,
    value: p.kg,
    color: p.color,
  }));
  const scope = focus?.element ? rows.filter((i) => matches(R, i, { element: focus.element })) : rows;
  const byFamily = sumBy((i) => familyOf(R.boq[i].material).id, scope, s.kg);
  const familySlices: Slice[] = FAMILIES.filter((f) => (byFamily.get(f.id) ?? 0) > 0).map((f) => ({
    key: f.id,
    label: f.label,
    value: byFamily.get(f.id)!,
    color: familyColor(f),
  }));
  const rowsKg = rows.reduce((a, i) => a + s.kg[i], 0);
  const elementLabel = (id?: string) => elementSlices.find((x) => x.key === id)?.label;
  const familyLabel = (id?: string) => FAMILIES.find((f) => f.id === id)?.label;
  const focusKg = focus ? rows.filter((i) => matches(R, i, focus)).reduce((a, i) => a + s.kg[i], 0) : rowsKg;
  const pick = (f: Focus) => setPin(sameFocus(pin, f) ? null : f);

  // pile sizes: only rows of types whose sizes changed are rescaled; others keep typed quantities
  const editPiles = (id: string, sizes: Partial<PileSizes>) => {
    const next: PileEdits = id ? { ...pileEdits, [id]: { ...pileEdits[id], ...sizes } } : {};
    const base = R.boq.map((r) => r.qty);
    const after = withPileEdits(R, base, next);
    const before = withPileEdits(R, base, pileEdits);
    const pileRows = new Set((R.piles ?? []).map((t) => t.row));
    setQty(qty.map((q, i) => (after[i] !== before[i] || (!id && pileRows.has(i)) ? after[i] : q)));
    setPileEdits(next);
    if (!id) setFacts({ ...facts, pile: R.pile_length_m || 6 });
  };
  const setPile = (v: string) => {
    const n = parseFloat(v);
    if (!(n > 0)) return;
    setFacts({ ...facts, pile: n });
    if (R.piles?.length) {
      // the fact sets every type; a type's own length still wins
      const next: PileEdits = { ...pileEdits, all: { ...pileEdits.all, length_m: n } };
      const base = R.boq.map((r) => r.qty);
      const after = withPileEdits(R, base, next);
      const before = withPileEdits(R, base, pileEdits);
      setQty(qty.map((q, i) => (after[i] !== before[i] ? after[i] : q)));
      setPileEdits(next);
    } else setQty(withPileLength(R, qty, n));
  };
  const setArea = (v: string) => {
    const a = parseFloat(v) > 0 ? v : "";
    setFacts({ ...facts, area: a });
    setQty(withFloorArea(R, qty, +a));
  };
  const downloadCsv = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([boqCsv(R, used, active, facts, ratios, stagesOn, back) + pileCsv(R, pileEdits)], { type: "text/csv" }));
    a.download = `${R.name}_materials.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const downloadXlsx = () => {
    const bytes = workbook({ report: R, qty: used, active, facts, picks: ratios, stagesOn, backing: back, limits });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `${R.name}_embodied_carbon.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const edits = qty.filter((q, i) => q !== R.boq[i].qty).length;
  const picked = Object.keys(ratios).length;
  const setWall = (id: string, metres: number | undefined) => {
    const next = { ...wallEdits };
    if (metres == null) delete next[id];
    else next[id] = metres;
    // rows of untouched groups keep any quantity typed by hand
    const base = withWallEdits(R, R.boq.map((r) => r.qty), next);
    const before = withWallEdits(R, R.boq.map((r) => r.qty), wallEdits);
    setQty(qty.map((q, i) => (base[i] !== before[i] ? base[i] : q)));
    setWallEdits(next);
  };
  // the wall group a BoQ row comes from, to show it on the drawing
  const groupOfRow = useMemo(() => {
    const out = new Map<number, { plan: number; group: string }>();
    R.plans.forEach((_, k) => wallGroups(R, k).forEach((g) => g.rows.forEach((i) => out.set(i, { plan: k, group: g.key }))));
    return out;
  }, [R]);
  const locate = (i: number) => {
    const g = groupOfRow.get(i);
    if (!g) return undefined;
    return () => {
      setPanel(true);
      setSourcePage(null);
      setPlanIx(g.plan);
      setDrawPick({ group: g.group });
    };
  };
  const litGroup = hover?.row != null && groupOfRow.get(hover.row)?.plan === planIx ? groupOfRow.get(hover.row)!.group : undefined;
  const wholeFamilies = sumBy((i) => familyOf(R.boq[i].material).id, all, s.kg);
  const finalReport = () => {
    const title = document.title;
    document.title = `${R.name} final report`; // becomes the PDF file name
    document.body.classList.add("print-final");
    window.addEventListener(
      "afterprint",
      () => {
        document.body.classList.remove("print-final");
        document.title = title;
      },
      { once: true },
    );
    window.print();
  };

  return (
    <>
    <div className={`desk${panel ? " with-panel" : ""}`}>
    <article className="sheet" ref={sheetRef}>
      <div
        className={`totals no-print${headGone ? " shown" : ""}`}
        aria-hidden={!headGone}
        style={panel && sheetBox ? { left: sheetBox.left, width: sheetBox.width } : undefined}
      >
        <span className="totals-name">{name}</span>
        <span>
          <span className="muted">Embodied carbon </span>
          <b className={flash} key={`t${Math.round(s.total)}`}>{fmt(s.total)}</b> <span className="muted">kgCO₂e</span>
        </span>
        <span>
          <span className="muted">Intensity </span>
          <b className={flash} key={`i${area ? Math.round(s.total / area) : 0}`}>{area ? fmt(s.total / area) : "–"}</b>{" "}
          <span className="muted">kgCO₂e/m²</span>
        </span>
        <span>
          <span className="muted">Not assumed </span>
          <b className={flash} key={`a${Math.round(pct(by.assumed))}`}>{fmt(100 - pct(by.assumed))}%</b>
        </span>
        {anySwap && (
          <span className={s.saved >= 0 ? "good" : "bad"}>
            <span>Swaps </span>
            <b className={flash} key={`s${Math.round(s.saved)}`}>{signed(-s.saved)}</b>
            {cost.cad !== 0 && <span className="muted"> · {money(cost.cad)}</span>}
          </span>
        )}
        {edits > 0 && (
          <span className="muted">
            {edits} quantit{edits > 1 ? "ies" : "y"} edited
          </span>
        )}
        {picked > 0 && (
          <span className="muted">
            {picked} product{picked > 1 ? "s" : ""} picked
          </span>
        )}
        <span className="spacer" />
        {!panel && R.plans.length > 0 && (
          <button className="btn quiet" tabIndex={headGone ? 0 : -1} onClick={() => setPanel(true)}>
            Drawings
          </button>
        )}
        <button className="btn" tabIndex={headGone ? 0 : -1} onClick={finalReport}>
          Final report
        </button>
      </div>
      <h1>{name}</h1>
      <nav className="jump no-print" aria-label="Sections of this report">
        {!isList && open.length > 0 && <a href="#open">To confirm</a>}
        <a href="#carbon">Carbon</a>
        {(!isList || area > 0) && <a href="#limits">Limits</a>}
        {stages && <a href="#stages">Stages</a>}
        {R.swaps.length > 0 && <a href="#swaps">Swaps</a>}
        {!isList && (R.piles?.length ?? 0) > 0 && <a href="#piles">Piles</a>}
        {!isList && <a href="#check">Set check</a>}
        <a href="#materials">Materials</a>
      </nav>

      <div ref={headRef}>
      <dl className="kpis">
        <div className="kpi">
          <dt tabIndex={0} className="tip" data-tip="Total A1–A3 carbon of all materials, with your edits and swaps.">Embodied carbon</dt>
          <dd className="kpi-value">
            <b className={flash} key={Math.round(s.total)}>{fmt(s.total)}</b> <span className="unit">kgCO₂e</span>
          </dd>
          <dd className="kpi-sub">
            {!assumedIn ? (
              "drawn and confirmed values only"
            ) : R.range && R.range.high_kg - R.range.low_kg >= 1 ? (
              <span tabIndex={0} className="tip" data-tip={`Where the drawings leave the product open, the total with the lowest and highest product we have an EPD for. Low: ${[...new Set(R.range.lines.map((x) => x.low[0]))].join(", ")}. High: ${[...new Set(R.range.lines.map((x) => x.high[0]))].join(", ")}. Before your edits and swaps.`}>
                Range {fmt(R.range.low_kg)} to {fmt(R.range.high_kg)}
              </span>
            ) : (
              `${R.module}, cradle to gate`
            )}
          </dd>
        </div>
        <div className="kpi">
          <dt tabIndex={0} className="tip" data-tip="Embodied carbon per m² of floor area (A1–A3).">Intensity</dt>
          <dd className="kpi-value">
            <b className={flash} key={area ? Math.round(s.total / area) : 0}>{area ? fmt(s.total / area) : "–"}</b> <span className="unit">kgCO₂e/m²</span>
          </dd>
          <dd className="kpi-sub">over {area ? `${fmt(area)} m² (${fmt(area * 10.7639)} sq ft)` : "–"} of floor</dd>
          {homes.n > 1 && (
            <dd className="kpi-sub">
              <span tabIndex={0} className="tip" data-tip={homes.from === "entered" ? "A1–A3 divided by the dwellings you entered." : `A1–A3 divided by the dwellings ${homes.from === "drawings" ? "the drawings state" : "in the set's file name"}. Change it under Dwellings.`}>
                {fmt(s.total / homes.n)} kgCO₂e per dwelling
              </span>
            </dd>
          )}
        </div>
        <div className="kpi">
          <dt
            tabIndex={0} className="tip"
            data-tip={
              isList
                ? "Share of the carbon from rows as entered or counted from your dimensions; the rest used a default (named on the row)."
                : "Share of the carbon that comes from the drawings or from your own answers. The rest is not on the drawings and was assumed: confirm it in the list below."
            }
          >
            {isList ? "As entered" : assumedIn ? "Not assumed" : "Left out"}
          </dt>
          <dd className="kpi-value">
            {assumedIn ? (
              <>
                <b className={flash} key={`n${Math.round(pct(by.assumed))}`}>{fmt(100 - pct(by.assumed))}</b> <span className="unit">%</span>
              </>
            ) : (
              <>
                <b className={flash} key={`l${Math.round(by.assumed)}`}>{fmt(by.assumed)}</b> <span className="unit">kgCO₂e</span>
              </>
            )}
          </dd>
          <dd className="kpi-sub">{isList ? `${fmt(pct(by.assumed))}% used a default` : assumedIn ? "from the drawings or your answers" : "not on the drawings, so not counted"}</dd>
        </div>
        {wholeLife != null && (
          <div className="kpi">
            <dt tabIndex={0} className="tip" data-tip="A1–A3 plus the later stages ticked in the life cycle table: transport to site, construction, replacements and end of life, at published default rates. Module D not counted.">
              {allStages ? "Whole life" : "Counted stages"}
            </dt>
            <dd className="kpi-value">
              <b className={flash} key={`w${Math.round(wholeLife)}`}>{fmt(wholeLife)}</b> <span className="unit">kgCO₂e</span>
            </dd>
            <dd className="kpi-sub">{allStages ? "A1–C4" : onStages.map((x) => x.id.replace("-", "–")).join(", ")}</dd>
          </div>
        )}
      </dl>
      {!isList && (
        <div className="vouch">
          <div className="vouch-bar" role="img" aria-label={`${fmt(pct(by.drawings))}% from the drawings, ${fmt(pct(by.yours))}% your answers, ${fmt(pct(by.assumed))}% still to confirm`}>
            <i className="seg-drawn" style={{ width: `${pct(by.drawings)}%` }} />
            <i className="seg-yours" style={{ width: `${pct(by.yours)}%` }} />
            <i className="seg-open" style={{ width: `${pct(by.assumed)}%` }} />
          </div>
          <ul className="vouch-key">
            <li>
              <Sign kind="measured" /> From the drawings <b>{fmt(pct(by.drawings))}%</b>
            </li>
            <li>
              <Sign kind="confirmed" /> Your answers <b>{fmt(pct(by.yours))}%</b>
            </li>
            <li>
              <Sign kind="assumed" />
              {open.some((o) => !o.done) ? (
                <a className="link no-print-link" href="#open">
                  {assumedIn ? "Still to confirm" : "Left out until you confirm"}
                </a>
              ) : (
                "Still to confirm"
              )}{" "}
              <b>{fmt(pct(by.assumed))}%</b>
              {open.some((o) => !o.done) && <span className="muted">{open.filter((o) => !o.done).length} values</span>}
            </li>
            <li className="no-print">
              <label className="check">
                <input type="checkbox" checked={assumedIn} onChange={(e) => setAssumedIn(e.target.checked)} /> Count them at assumed values
              </label>
            </li>
          </ul>
        </div>
      )}
      <div className={`head${panel ? " no-thumb" : ""}`}>
        <dl className="facts">
          <div>
            <dt tabIndex={0} className="tip" data-tip={isList ? "Floor area, for kgCO₂e per m². Leave it empty for a deck, fence or slab." : "Floor area read from the drawings. Type a number to override it."}>
              Floor area
            </dt>
            <dd>
              <CommitInput value={facts.area} placeholder={area ? fmt(area) : "–"} onCommit={setArea} className="inline" label="Floor area in m²" /> m²
              {R.area_stated && (
                <span className="muted small block">
                  Measured {fmt(R.floor_area_m2, 1)} m²; the drawings state {fmt(R.area_stated.m2, 1)} m²
                  <PageLinks report={R} page={R.area_stated.page} onPage={showPage} />
                </span>
              )}
            </dd>
          </div>
          {isList ? (
            <div>
              <dt tabIndex={0} className="tip" data-tip="Rows typed, pasted or counted from a template's dimensions. Each row names its EPD.">Source</dt>
              <dd>Material list, {R.boq.length} rows</dd>
            </div>
          ) : (
          <div>
            <dt tabIndex={0} className="tip" data-tip="How the drawings were read: our rules, plus AI only where they left a gap.">Read by</dt>
            <dd>
              {R.engine === "hybrid" ? "Drawing rules, AI for gaps" : "Drawing rules"}
              {R.api && <span className="muted"> · ${R.api.cost_usd.toFixed(3)}</span>}
              {R.ai_reason && <span className="muted small block">{R.ai_reason}</span>}
              {R.scanned_pages && R.scanned_pages.length > 0 && (
                <span className="muted small block">
                  Scanned set: {R.scanned_pages.length} sheets read off the picture. Check the plan outline.
                </span>
              )}
            </dd>
          </div>
          )}
          {R.region && R.region.code !== "CA" && (
            <div>
              <dt tabIndex={0} className="tip" data-tip="Whose EPD data the carbon factors come from. Change it in Settings, Report defaults.">Carbon factors</dt>
              <dd>
                {R.region.name}
                {R.region.canadian.length > 0 && (
                  <span tabIndex={0} className="muted small block tip" data-tip={`Canadian factor used for: ${R.region.canadian.map((m) => m.replace(/_/g, " ")).join(", ")}.`}>
                    {R.region.canadian.length} materials have no factor on file for this region; the Canadian one is used
                  </span>
                )}
              </dd>
            </div>
          )}
          <div>
            <dt tabIndex={0} className="tip" data-tip="A1–A3: raw materials, transport to factory and manufacturing. The headline numbers are A1–A3.">Life cycle stages</dt>
            <dd>{R.module}</dd>
          </div>
          {anySwap && (
            <div>
              <dt tabIndex={0} className="tip" data-tip="Carbon and material price change of the swaps you ticked. Prices are retail, material only, no labour.">
                Swaps ticked
              </dt>
              <dd>
                <b className={`num ${s.saved >= 0 ? "good" : "bad"}`}>{signed(-s.saved)}</b> kgCO₂e
                <span className="muted">
                  {" · "}
                  {cost.cad !== 0 ? `${money(cost.cad)} material` : "no price change"}
                  {cost.unpriced > 0 && `, ${cost.unpriced} not priced`}
                </span>
              </dd>
            </div>
          )}
          {!isList && (
          <div>
            <dt
              tabIndex={0} className="tip"
              data-tip={
                R.pile_length_page
                  ? `Read from page ${R.pile_length_page} of the drawings.`
                  : "Not shown on the drawings. Change it to match the geotechnical report."
              }
            >
              Screw pile length
            </dt>
            <dd>
              <CommitInput value={facts.pile} onCommit={setPile} className="inline" label="Screw pile length in m" /> m
              {R.pile_length_page ? <PageLinks report={R} page={R.pile_length_page} onPage={showPage} /> : null}
            </dd>
          </div>
          )}
          {!isList && (
          <div>
            <dt
              tabIndex={0} className="tip"
              data-tip={homes.from === "drawings" ? `Read from page ${homes.page} of the drawings. Type a number to change it.` : homes.from === "name" ? "Read from the set's file name. Type a number to change it." : "Homes in the building, for a per-dwelling figure."}
            >
              Dwellings
            </dt>
            <dd>
              <CommitInput
                value={facts.units ?? ""}
                placeholder={String(homes.n)}
                onCommit={(v) => setFacts({ ...facts, units: parseInt(v, 10) > 0 ? String(parseInt(v, 10)) : "" })}
                className="inline"
                label="Dwellings in the building"
              />
              {homes.from === "name" && <span className="muted"> from file name</span>}
              {homes.from === "drawings" && homes.page ? <PageLinks report={R} page={homes.page} onPage={showPage} /> : null}
            </dd>
          </div>
          )}
          <div>
            <dt tabIndex={0} className="tip" data-tip="Where the building is: a province, state, country or city. Puts its limits first and shows on the final report.">Jurisdiction</dt>
            <dd>
              <input className="inline place" list="places" aria-label="Jurisdiction" placeholder="Not set" maxLength={60} value={facts.jurisdiction} onChange={(e) => setFacts({ ...facts, jurisdiction: e.target.value })} />
              <datalist id="places">
                {[...new Set([...JURISDICTIONS.filter(Boolean), ...(limits ?? []).map((l) => l.place)])].map((j) => (
                  <option key={j} value={j} />
                ))}
              </datalist>
            </dd>
          </div>
        </dl>
        {R.plans[0] && !panel && (
          <button className="thumb-open" onClick={() => setPanel(true)} aria-label="Open the drawings" disabled={panel}>
            <PlanThumb plan={R.plans[0]} />
            <span className="open-label">Open the drawings and 3D model</span>
          </button>
        )}
      </div>
      </div>

      {kept && onStartOver && (
        <p className="kept-edits no-print">
          Your edits from last time are back.{" "}
          <button
            className="link"
            onClick={() => {
              clearDraft(deviceStore(), R);
              onStartOver();
            }}
          >
            Start over from the drawings
          </button>
        </p>
      )}
      {R.gaps.length > 0 && (
        <p className="gaps">
          {isList ? (
            <b tabIndex={0} className="tip" data-tip="Rows that could not be counted, and what to enter so they can be.">Not counted:</b>
          ) : (
            <b tabIndex={0} className="tip" data-tip="Things the drawings did not show. Each is either assumed or left out, as noted.">Not on the drawings:</b>
          )}{" "}
          {R.gaps.map((g, i) => (
            <span key={i}>
              {i > 0 && "; "}
              {g.lost}
              {isList && g.reason ? `: ${g.reason}` : ""} ({g.action || "not counted"})
            </span>
          ))}
        </p>
      )}

      {!isList && (
        <OpenItems
          report={R}
          items={open}
          total={full.total}
          choices={choices(R)}
          picks={picks}
          confirmed={confirmed}
          onPick={(keys, name) => setPicks({ ...picks, ...Object.fromEntries(keys.map((k) => [k, name])) })}
          onConfirm={(key, on) => setConfirmed(on ? [...confirmed, key] : confirmed.filter((k) => k !== key))}
          onPiles={() => document.getElementById("piles")?.scrollIntoView({ behavior: "smooth" })}
          onRows={(rows) => {
            setFloorIx(0);
            setPin({ row: rows[0] });
            tableRef.current?.scrollIntoView({ behavior: "smooth" });
          }}
        />
      )}

      <section id="carbon">
        <h2>Embodied carbon</h2>
        {!isList && (
        <FloorSlider
          stops={stops}
          value={floorIx}
          onChange={(i) => {
            setFloorIx(i);
            setPin(null);
          }}
          active={focus?.element}
          onHover={(k) => setHover(k ? { element: k } : null)}
        />
        )}
        <div className="charts">
          <Donut
            title={isList ? "By group" : floorName ? `${floorName}, by building element` : "By building element"}
            slices={elementSlices}
            active={focus?.element}
            centre={
              focus?.element
                ? {
                    value: fmt(focusKg),
                    unit: "kgCO₂e",
                    label: elementLabel(focus.element),
                  }
                : { value: fmt(rowsKg), unit: "kgCO₂e", label: floorName }
            }
            onHover={(k) => setHover(k ? { element: k } : null)}
            onPick={(k) => pick({ element: k })}
          />
          <Donut
            title={focus?.element ? `${elementLabel(focus.element)} by material` : floorName ? `${floorName}, by material` : "By material"}
            slices={familySlices}
            active={focus?.family}
            centre={
              focus?.family
                ? {
                    value: fmt(focusKg),
                    unit: "kgCO₂e",
                    label: familyLabel(focus.family),
                  }
                : {
                    value: fmt(scope.reduce((a, i) => a + s.kg[i], 0)),
                    unit: "kgCO₂e",
                    label: elementLabel(focus?.element) ?? floorName,
                  }
            }
            onHover={(k) => setHover(k ? { element: focus?.element, family: k } : pin ? null : null)}
            onPick={(k) => pick({ element: focus?.element, family: k })}
          />
        </div>
        <p className="selection">
          {pin ? (
            <>
              Filtered to <b>{[elementLabel(pin.element), familyLabel(pin.family)].filter(Boolean).join(", ")}</b>
              <button className="link" onClick={() => setPin(null)}>
                Clear
              </button>
              <button className="link" onClick={() => tableRef.current?.scrollIntoView({ behavior: "smooth" })}>
                See rows
              </button>
            </>
          ) : (
            <span className="muted no-print">Click a slice to filter the materials below.</span>
          )}
        </p>
      </section>

      {/* city limits are per m² of a dwelling: a deck or fence with no floor area has none */}
      {(!isList || area > 0) && <TargetsTable results={targets} jurisdiction={facts.jurisdiction} />}

      {stages && R.stages && <StagesTable stages={R.stages} lines={stages} area={area} on={stagesOn} onToggle={toggleStage} />}

      {R.swaps.length > 0 && (
        <section id="swaps">
          <h2>Material swaps</h2>
          <p className="muted small">
            Worked out on this design&apos;s own quantities, for products the drawings name and where the drawings allow the swap.
            {shownSwaps.length === 0 && " None on file would cut this design by 1% or more."}
          </p>
          {shownSwaps.length > 0 && (
          <table className="plain swaps">
            <thead>
              <tr>
                <th style={{ width: 32 }} />
                <th>Swap</th>
                <th>Per unit (kgCO₂e)</th>
                <th className="r">Carbon (kgCO₂e)</th>
                <th className="r">
                  <span tabIndex={0} className="tip tip-below" data-tip="Retail material price change at today's quantities, checked 2026-11-14. No labour, trim or accessories. Hover a figure for the products and stores.">
                    Material cost
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shownSwaps.map((sw) => (
                <tr key={sw.id} className={active[sw.group] === sw.id ? "picked" : ""}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={sw.label}
                      checked={active[sw.group] === sw.id}
                      onChange={(e) =>
                        setActive({
                          ...active,
                          [sw.group]: e.target.checked ? sw.id : undefined,
                        })
                      }
                    />
                  </td>
                  <td>
                    <span tabIndex={0} className="tip" data-tip={[sw.note, `EPD: ${sw.factor}`].filter(Boolean).join(" · ")}>
                      {arrows(sw.label)}
                    </span>
                  </td>
                  <td className="num nowrap small">
                    {(() => {
                      const u = swapPerUnit(R.boq, sw);
                      return u ? `${fmt(u.before, 1)} → ${fmt(u.after, 1)} per ${u.unit}` : "–";
                    })()}
                  </td>
                  <td className={`r num nowrap ${sw.saved_kg >= 0 ? "good" : "bad"}`}>
                    <span tabIndex={0} className="tip tip-below" data-tip={`${signed(-100 * sw.saved_pct, 1)}% of the total`}>
                      {signed(-sw.saved_kg)}
                    </span>{" "}
                    <span className="small">{sw.saved_kg >= 0 ? "lower" : "higher"}</span>
                  </td>
                  <td className="r num nowrap">
                    {(() => {
                      const c = swapCost(R, sw, qty);
                      if (c == null || !sw.cost) return <span className="muted small">no price on file</span>;
                      return (
                        <span tabIndex={0} className="tip tip-below" data-tip={`${sw.cost.basis}. ${sw.cost.sources.join(" · ")}`}>
                          {money(c)} <span className="small muted">{c < 0 ? "cheaper" : c > 0 ? "dearer" : ""}</span>
                        </span>
                      );
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
          {R.swaps.length > worthSwaps.length && (
            <p className="small no-print">
              <button className="link" aria-expanded={everySwap} onClick={() => setEverySwap(!everySwap)}>
                {everySwap ? "Show only swaps that save 1% or more" : `Show ${R.swaps.length - worthSwaps.length} more that save under 1% or add carbon`}
              </button>
            </p>
          )}
        </section>
      )}

      {R.reused && R.reused.rows.length > 0 && <Reused reused={R.reused} />}

      <PileTable report={R} edits={pileEdits} kg={s.kg} onEdit={editPiles} onPage={showPage} />

      {!isList && R.sheets.length > 0 && (
        <section id="check">
          <h2>Drawing set check</h2>
          <p>
            <b className="num">{sheets.used.length}</b> of <b className="num">{R.sheets.length}</b> sheets feed a number in this report. {R.not_counted.length > 0 && `${R.not_counted.length} drawn layers have no carbon factor on file and are listed under Method and sources.`}
          </p>
          {sheets.unused.length > 0 && (
            <details>
              <summary>{sheets.unused.length} sheets feed no number: check none of them holds something to count</summary>
              <ul className="sheet-list">
                {sheets.unused.map((x) => (
                  <li key={x.page}>
                    <span className="code">{x.sheet_no}</span> {tidy(x.title)} <PageLinks report={R} page={x.page} onPage={showPage} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      <MaterialsTable
        ref={tableRef}
        report={R}
        rows={rows}
        qty={qty}
        kg={s.kg}
        total={s.total}
        swapped={s.swapped}
        pin={pin}
        hover={hover}
        onHover={setHover}
        onClearPin={() => setPin(null)}
        onQty={(i, v) => {
          const n = parseFloat(v);
          if (!isNaN(n) && n >= 0) setQty(qty.map((q, j) => (j === i ? n : q)));
        }}
        onReset={() => {
          setQty(R.boq.map((r) => r.qty));
          setWallEdits({});
          setPileEdits({});
        }}
        onCsv={downloadCsv}
        onXlsx={downloadXlsx}
        locate={locate}
        onPage={showPage}
        floor={floorName}
        onClearFloor={() => setFloorIx(0)}
        filterLabel={pin ? [elementLabel(pin.element), familyLabel(pin.family), pin.row != null && tidy(R.boq[pin.row].item)].filter(Boolean).join(", ") : ""}
        backing={back}
      />

      {R.plans.length > 0 && (
        <section className="print-only">
          <h2>What was measured</h2>
          {R.plans.length > 1 && (
            <div className="tabs" role="tablist">
              {R.plans.map((p, i) => (
                <button key={i} role="tab" aria-selected={i === floorTab} onClick={() => setFloorTab(i)}>
                  {p.floor}
                </button>
              ))}
            </div>
          )}
          <PlanView plan={R.plans[Math.min(floorTab, R.plans.length - 1)]} setName={R.name} />
        </section>
      )}

      {/* one line on the page; the working behind the numbers opens from it */}
      <section className="appendix">
        <details>
        <summary>Method and sources</summary>
        {!isList && (
        <details>
          <summary>Sheets ({R.sheets.length})</summary>
          <table className="plain compact">
            <tbody>
              {R.sheets.map((x, i) => (
                <tr key={i}>
                  <td className="code">{x.sheet_no}</td>
                  <td>{x.title}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        )}
        <details>
          <summary>Method notes ({R.notes.length})</summary>
          <ul>
            {R.notes.map((n, i) => (
              <li key={i}>{note(n)}</li>
            ))}
          </ul>
        </details>
        {R.stages && (
          <details>
            <summary>Life cycle rates ({R.stages.rates.length})</summary>
            <table className="plain compact">
              <tbody>
                {R.stages.rates.map((x, i) => (
                  <tr key={i}>
                    <td className="code">{x.stage.replace(" ", ", ")}</td>
                    <td>
                      {x.what}: <span className="num">{x.value}</span> {x.unit}
                    </td>
                    <td className="muted">
                      {x.source}
                      {x.note && `. ${x.note}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
        {!isList && (
        <details>
          <summary>Not counted ({R.not_counted.length})</summary>
          <ul>
            {R.not_counted.map((n, i) => (
              <li key={i}>{tidy(n)}</li>
            ))}
          </ul>
        </details>
        )}
        </details>
      </section>
      <div className="finish no-print">
        <span className="muted">Quantities and swaps look right?</span>
        <button className="btn tip" data-tip="Summary, city limits, contribution analysis, every row with its page, and the alternatives." onClick={downloadXlsx}>
          Excel workbook
        </button>
        <button className="btn primary tip" data-tip="Two-page summary PDF with your edits and swaps." onClick={finalReport}>
          Generate final report
        </button>
      </div>
      <p className="print-only print-foot">
        Carbon Ledger · {R.name} · A1–A3 · printed {new Date().toISOString().slice(0, 10)}
      </p>
    </article>
    {panel && sourcePage != null && R.drawing ? (
      <SourcePage
        key={`${sourcePage}|${sourceFind?.q ?? ""}`}
        report={R}
        page={sourcePage}
        find={sourceFind}
        onBack={R.plans.length > 0 ? () => setSourcePage(null) : undefined}
        onClose={() => {
          setSourcePage(null);
          setPanel(false);
        }}
      />
    ) : panel && R.plans.length > 0 && (
      <DrawingPanel
        report={R}
        plan={planIx}
        onPlan={(i) => {
          setPlanIx(i);
          setDrawPick(null);
        }}
        pick={drawPick}
        onPick={setDrawPick}
        lit={litGroup}
        qty={qty}
        kg={s.kg}
        edits={wallEdits}
        onWall={setWall}
        picks={picks}
        onProduct={(key, name) => setPicks({ ...picks, [key]: name })}
        active={active}
        onSwap={(group, id) => setActive({ ...active, [group]: id })}
        onQty={(i, v) => {
          const n = parseFloat(v);
          if (!isNaN(n) && n >= 0) setQty(qty.map((q, j) => (j === i ? n : q)));
        }}
        onClose={() => setPanel(false)}
        element={focus?.element}
        floor={floorKey === WHOLE ? undefined : floorKey}
        onElement={(id) => setPin(id ? { element: id } : null)}
      />
    )}
    </div>
    <FinalReport
      report={R}
      name={name}
      total={s.total}
      stages={stages ? onStages : null}
      area={area}
      areaEdited={!!facts.area}
      jurisdiction={facts.jurisdiction}
      targets={targets}
      dwellings={homes.n}
      elements={stackOf(all).map((x) => ({ key: x.key, label: x.label, value: x.kg, color: x.color }))}
      materials={FAMILIES.filter((f) => (wholeFamilies.get(f.id) ?? 0) > 0).map((f) => ({
        key: f.id,
        label: f.label,
        value: wholeFamilies.get(f.id)!,
        color: familyColor(f),
      }))}
      floors={stops}
      byStatus={s.byStatus}
      yours={by.yours}
      assumed={by.assumed}
      swaps={R.swaps.filter((sw) => active[sw.group] === sw.id).map((sw) => ({ label: sw.label, factor: sw.factor, saved: sw.saved_kg, cad: swapCost(R, sw, qty) }))}
      swapCad={cost.cad}
      saved={s.saved}
      edits={edits + picked}
      top={[...all]
        .sort((a, b) => s.kg[b] - s.kg[a])
        .slice(0, 8)
        .map((i) => ({ item: R.boq[i].item, floor: floorOf(R, i) === WHOLE ? "Whole building" : floorOf(R, i), kg: s.kg[i], status: shownStatus(R.boq[i].status, back[i]) }))}
    />
    </>
  );
}

// Existing material a renovation or addition keeps: listed apart, never in the total.
function Reused({ reused }: { reused: NonNullable<Report["reused"]> }) {
  return (
    <section>
      <h2>
        <span tabIndex={0} className="tip" data-tip="Rows you marked existing. Keeping them means this carbon is not spent again. It is not taken off the total.">
          Kept, not counted
        </span>
      </h2>
      <p className="muted small">
        Keeping these saves about <b className="num">{fmt(reused.total_kg)}</b> kgCO₂e (A1–A3) against building them new.
      </p>
      <table className="plain">
        <thead>
          <tr>
            <th>Item</th>
            <th className="r">Quantity</th>
            <th>Unit</th>
            <th className="r">kgCO₂e if new</th>
          </tr>
        </thead>
        <tbody>
          {reused.rows.map((r, i) => (
            <tr key={i}>
              <td>
                <span tabIndex={0} className="tip" data-tip={[r.note, r.factor && `EPD: ${r.factor}`].filter(Boolean).join(" · ")}>{r.item}</span>
              </td>
              <td className="r num">{fmt(r.qty, 2)}</td>
              <td>{r.unit}</td>
              <td className="r num">{fmt(r.kgco2e)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
