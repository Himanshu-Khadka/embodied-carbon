"use client";

import { useEffect, useRef, useState } from "react";
import { blankRow, fromEngine, type ItemRow, parseList, toEngine, UNITS } from "@/lib/itemlist";

interface Material {
  key: string;
  name: string;
  unit: string;
  category: string;
  factor: string;
  insulation: boolean;
}
interface Template {
  id: string;
  label: string;
  params: { key: string; label: string; unit: string; default: number }[];
}

const DRAFT = "cl_material_list"; // unsent list, kept in this browser only

function loadDraft(): { name: string; area: string; rows: ItemRow[] } | null {
  try {
    const raw = localStorage.getItem(DRAFT);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** A material list instead of a drawing set: a deck, slab, fence, garage, addition, renovation. */
export function MaterialList({ onResult, onBack }: { onResult: (res: Response) => Promise<void>; onBack: () => void }) {
  const [materials, setMaterials] = useState<Material[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  // shown only after a click, never server-rendered, so the saved draft can seed the state
  const [draft] = useState(loadDraft);
  const [name, setName] = useState(draft?.name ?? "");
  const [area, setArea] = useState(draft?.area ?? "");
  const [rows, setRows] = useState<ItemRow[]>(draft?.rows?.length ? draft.rows : [blankRow()]);
  const [tid, setTid] = useState("");
  const [params, setParams] = useState<Record<string, string>>({});
  const [paste, setPaste] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch("/api/items/catalogue")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`The server answered ${r.status}.`))))
      .then((d) => {
        setMaterials(d.materials ?? []);
        setTemplates(d.templates ?? []);
      })
      .catch(() => setError("The material library could not be loaded. Is the carbon engine running?"));
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT, JSON.stringify({ name, area, rows }));
    } catch {
      /* private window: the draft just isn't kept */
    }
  }, [name, area, rows]);

  const set = (i: number, patch: Partial<ItemRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch, ...(("qty" in patch || "unit" in patch) && r.rule ? { rule: undefined } : {}) } : r)));
  const tpl = templates.find((t) => t.id === tid);
  const byKey = new Map(materials.map((m) => [m.key, m]));
  const filled = rows.filter((r) => r.description.trim() || r.material || r.qty.trim());

  async function addTemplate() {
    if (!tpl) return;
    setError("");
    const values = Object.fromEntries(tpl.params.map((p) => [p.key, params[p.key] ?? String(p.default)]));
    const res = await fetch("/api/items/template", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: tpl.id, params: values }),
    }).catch(() => null);
    const d = await res?.json().catch(() => null);
    if (!res?.ok) return setError(d?.detail ?? "The template could not be counted.");
    const add = (d.rows as Record<string, unknown>[]).map(fromEngine);
    setRows([...rows.filter((r) => r.description.trim() || r.material || r.qty.trim()), ...add]);
    if (!name) setName(tpl.label.replace(/ \(.*\)$/, ""));
  }

  function addParsed(text: string) {
    const got = parseList(text);
    if (!got.length) return setError("No rows found. Each line needs a description, a quantity and a unit.");
    setError("");
    setRows([...filled, ...got]);
    setPaste(null);
  }

  async function run() {
    const items = toEngine(rows);
    if (!items.length) return setError("Add at least one row.");
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/items", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim() || "Material list", floor_area_m2: area ? +area : null, items }),
      });
      await onResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="start list-page">
      <p className="eyebrow">
        <button className="link quiet-link" onClick={onBack}>
          Reports
        </button>{" "}
        / Material list
      </p>
      <h1>Material list</h1>
      <p className="lead">No drawing set? List the materials: a deck, slab, fence, garage, addition, renovation or small commercial job.</p>

      <div className="list-facts">
        <label>
          <span>Project name</span>
          <input className="field" value={name} maxLength={120} placeholder="Backyard deck" onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span>Floor area, m² (optional)</span>
          <input className="field" inputMode="decimal" value={area} placeholder="For kgCO₂e per m²" onChange={(e) => setArea(e.target.value.replace(/[^\d.]/g, ""))} />
        </label>
      </div>

      <section className="list-tools">
        <h2>Start from dimensions</h2>
        <div className="tpl-row">
          <select className="field" aria-label="Template" value={tid} onChange={(e) => setTid(e.target.value)}>
            <option value="">Pick a job</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          {tpl?.params.map((p) => (
            <label key={p.key} className="tpl-param">
              <span>{p.label}</span>
              <span className="with-unit">
                <input
                  className="field sm"
                  inputMode="decimal"
                  value={params[p.key] ?? String(p.default)}
                  onChange={(e) => setParams({ ...params, [p.key]: e.target.value })}
                />
                {p.unit}
              </span>
            </label>
          ))}
          {tpl && (
            <button className="btn" onClick={addTemplate}>
              Add rows
            </button>
          )}
        </div>
        {tpl && <p className="muted small">Counted with typical framing and footing rules. Each row says how; edit any of them.</p>}
      </section>

      <section className="list-tools">
        <div className="saved-head">
          <h2>
            Rows <span className="count">{filled.length}</span>
          </h2>
          <span className="saved-actions">
            <button className="btn quiet" onClick={() => setPaste(paste == null ? "" : null)}>
              Paste from a spreadsheet
            </button>
            <input
              ref={file}
              type="file"
              accept=".csv,.tsv,.txt,text/csv"
              className="sr-only"
              tabIndex={-1}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) addParsed(await f.text());
              }}
            />
            <button className="btn quiet" onClick={() => file.current?.click()}>
              Open CSV
            </button>
          </span>
        </div>
        {paste != null && (
          <div className="paste">
            <textarea
              className="field"
              rows={5}
              value={paste}
              placeholder={"Copy cells from Excel or a quote and paste here. Columns: description, quantity, unit, group\n2x6 SPF joists\t120\tlf\tDeck\n25 MPa concrete\t0.8\tm3\tFootings"}
              onChange={(e) => setPaste(e.target.value)}
            />
            <button className="btn" disabled={!paste.trim()} onClick={() => addParsed(paste)}>
              Add pasted rows
            </button>
          </div>
        )}
        <table className="plain list-table">
          <thead>
            <tr>
              <th>Description</th>
              <th>Material</th>
              <th className="r">Quantity</th>
              <th>Unit</th>
              <th className="r">
                <span tabIndex={0} className="tip tip-below" data-tip="For boards, slabs or insulation given by area.">
                  Thick, mm
                </span>
              </th>
              <th className="r">
                <span tabIndex={0} className="tip tip-below" data-tip="Imperial R-value, for insulation given by area.">
                  R
                </span>
              </th>
              <th>Group</th>
              <th>
                <span tabIndex={0} className="tip tip-below" data-tip="Kept in a renovation or addition: listed apart, not counted in the total.">
                  Existing
                </span>
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const m = byKey.get(r.material);
              return (
                <tr key={i}>
                  <td>
                    <input className="field sm" value={r.description} placeholder="2x6 SPF joists" aria-label="Description" onChange={(e) => set(i, { description: e.target.value })} />
                    {r.rule && <span className="muted small block">{r.rule}</span>}
                  </td>
                  <td>
                    <select className="field sm" value={r.material} aria-label="Material" title={m?.factor} onChange={(e) => set(i, { material: e.target.value })}>
                      <option value="">Match from description</option>
                      {materials.map((x) => (
                        <option key={x.key} value={x.key}>
                          {x.name} (per {x.unit})
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="r">
                    <input className="field sm num r" inputMode="decimal" value={r.qty} aria-label="Quantity" onChange={(e) => set(i, { qty: e.target.value })} />
                  </td>
                  <td>
                    <select className="field sm" value={r.unit} aria-label="Unit" onChange={(e) => set(i, { unit: e.target.value })}>
                      {!UNITS.includes(r.unit) && <option value={r.unit}>{r.unit}</option>}
                      {UNITS.map((u) => (
                        <option key={u}>{u}</option>
                      ))}
                    </select>
                  </td>
                  <td className="r">
                    <input className="field sm num r narrow" inputMode="decimal" value={r.thickness_mm} aria-label="Thickness in mm" onChange={(e) => set(i, { thickness_mm: e.target.value })} />
                  </td>
                  <td className="r">
                    <input className="field sm num r narrow" inputMode="decimal" value={r.r_value} aria-label="R-value" onChange={(e) => set(i, { r_value: e.target.value })} />
                  </td>
                  <td>
                    <input className="field sm" value={r.group} placeholder="Deck" aria-label="Group" onChange={(e) => set(i, { group: e.target.value })} />
                  </td>
                  <td className="c">
                    <input type="checkbox" checked={r.existing} aria-label="Existing, kept" onChange={(e) => set(i, { existing: e.target.checked })} />
                  </td>
                  <td className="r">
                    <button className="link quiet-link" aria-label="Remove row" onClick={() => setRows(rows.length > 1 ? rows.filter((_, j) => j !== i) : [blankRow()])}>
                      Remove
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="list-actions">
          <button className="btn" onClick={() => setRows([...rows, blankRow(rows[rows.length - 1]?.group ?? "")])}>
            Add row
          </button>
          {filled.length > 0 && (
            <button className="btn quiet" onClick={() => setRows([blankRow()])}>
              Clear list
            </button>
          )}
          <span className="spacer" />
          <button className="btn primary" disabled={busy || !filled.length} onClick={run}>
            {busy ? "Counting…" : "Estimate carbon"}
          </button>
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <p className="muted small">Rows the engine can’t match or convert are listed as not counted, with what to enter. Nothing is guessed.</p>
      </section>
    </div>
  );
}
