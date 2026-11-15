// Material list rows (no drawing set): what the list page edits and sends to the engine (items.py).

export interface ItemRow {
  description: string;
  material: string; // "" = match from the description
  qty: string;
  unit: string;
  thickness_mm: string;
  r_value: string;
  group: string;
  existing: boolean;
  // template rows carry how they were counted, and the concrete mix asked for
  rule?: string;
  strength_mpa?: number;
  air?: boolean;
}

export const UNITS = ["m3", "m2", "m", "kg", "t", "yd3", "ft3", "ft2", "ft", "lb", "board feet"];

export const blankRow = (group = ""): ItemRow => ({
  description: "",
  material: "",
  qty: "",
  unit: "m3",
  thickness_mm: "",
  r_value: "",
  group,
  existing: false,
});

/** Engine row -> editable row (templates send numbers). */
export function fromEngine(r: Record<string, unknown>): ItemRow {
  return {
    description: String(r.description ?? ""),
    material: String(r.material ?? ""),
    qty: r.qty == null ? "" : String(r.qty),
    unit: String(r.unit ?? "m3"),
    thickness_mm: r.thickness_mm == null ? "" : String(r.thickness_mm),
    r_value: r.r_value == null ? "" : String(r.r_value),
    group: String(r.group ?? ""),
    existing: !!r.existing,
    ...(r.rule ? { rule: String(r.rule) } : {}),
    ...(typeof r.strength_mpa === "number" ? { strength_mpa: r.strength_mpa } : {}),
    ...(typeof r.air === "boolean" ? { air: r.air } : {}),
  };
}

/** Editable rows -> the JSON the engine takes. Empty rows are dropped. */
export function toEngine(rows: ItemRow[]) {
  return rows
    .filter((r) => r.description.trim() || r.material || r.qty.trim())
    .map((r) => {
      const out: Record<string, unknown> = { description: r.description.trim(), qty: r.qty.trim(), unit: r.unit };
      if (r.material) out.material = r.material;
      if (r.thickness_mm.trim()) out.thickness_mm = r.thickness_mm.trim();
      if (r.r_value.trim()) out.r_value = r.r_value.trim();
      if (r.group.trim()) out.group = r.group.trim();
      if (r.existing) out.existing = true;
      if (r.rule) out.rule = r.rule;
      if (r.strength_mpa != null) out.strength_mpa = r.strength_mpa;
      if (r.air != null) out.air = r.air;
      return out;
    });
}

/** One line of a CSV (quotes allowed) or a tab-separated paste from a spreadsheet. */
function cells(line: string, sep: string): string[] {
  if (sep === "\t") return line.split("\t").map((c) => c.trim());
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const HEADS: Record<string, keyof ItemRow> = {
  description: "description", item: "description", material: "description", name: "description", product: "description",
  qty: "qty", quantity: "qty", amount: "qty",
  unit: "unit", units: "unit", uom: "unit",
  thickness: "thickness_mm", thickness_mm: "thickness_mm", "thickness (mm)": "thickness_mm",
  r: "r_value", "r-value": "r_value", r_value: "r_value", rvalue: "r_value",
  group: "group", element: "group", section: "group", category: "group",
  existing: "existing", kept: "existing",
};

/**
 * Rows from a pasted spreadsheet range or a CSV file. With a header row, columns are found by name
 * (description, qty, unit, thickness, r-value, group, existing); without one the order is
 * description, quantity, unit, group, existing (yes/no). A quantity written with its unit ("12 m3") is split.
 */
export function parseList(text: string): ItemRow[] {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const first = cells(lines[0], sep).map((c) => c.toLowerCase());
  const mapped = first.map((c) => HEADS[c]);
  const header = mapped.filter(Boolean).length >= 2 && !first.some((c) => /^\d/.test(c));
  const order: (keyof ItemRow | undefined)[] = header ? mapped : ["description", "qty", "unit", "group", "existing"];
  const out: ItemRow[] = [];
  for (const line of header ? lines.slice(1) : lines) {
    const row = blankRow();
    cells(line, sep).forEach((c, i) => {
      const key = order[i];
      if (!key || !c) return;
      if (key === "existing") row.existing = /^(y|yes|true|1|x|kept|existing)$/i.test(c);
      else (row[key] as string) = c;
    });
    const m = /^([\d.,]+)\s*([a-zA-Z³²].*)$/.exec(row.qty);
    if (m) {
      row.qty = m[1];
      if (!order.includes("unit") || !row.unit || row.unit === "m3") row.unit = m[2].trim();
    }
    row.qty = row.qty.replace(/,/g, "");
    if (row.description || row.qty) out.push(row);
  }
  return out;
}
