// Item names come off the drawings in capitals ("NON-COMBUSTIBLE RIGID INSULATION 1 (R-12.0)").
// Shown in sentence case they wrap less and read faster; codes and sizes keep their case.

const KEEP = new Set(["XPS", "EPS", "OSB", "GU", "GUL", "PVC", "CMU", "HSS", "LVL", "PSL", "LSL", "SPF", "CLT", "EPD", "OBC", "NBC", "T&G", "I", "O/C", "OC", "SOG", "UL", "ICF", "SIP", "HVAC", "DWV", "MDF", "ABS", "WRB", "ADU"]);

export function tidy(text: string): string {
  const letters = text.replace(/[^A-Za-z]/g, "");
  const caps = letters.replace(/[^A-Z]/g, "").length;
  if (!letters || caps < 0.8 * letters.length) return text; // already mixed case: leave it
  const out = text.replace(/[A-Za-z][A-Za-z&/'-]*/g, (word, at: number) => {
    const before = text[at - 1];
    if (before && /[0-9]/.test(before)) return word; // "600mm", "2x6"
    if (/[0-9]/.test(text[at + word.length] ?? "")) return word; // codes like "WA01", "R1"
    if (KEEP.has(word)) return word;
    // "I-JOIST" -> "I-joist", "R-12" stays
    const parts = word.split("-");
    return parts.map((p) => (KEEP.has(p) || p.length === 1 ? p : p.toLowerCase())).join("-");
  });
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Engine notes shout "NOT ON DRAWINGS"; show them as plain sentences. */
export function note(text: string): string {
  return tidy(text.replace(/NOT ON DRAWINGS/g, "not on drawings")).replace(/^not on drawings/, "Not on drawings");
}

/** "XPS foam -> EPS foam": a real arrow. The old font drew "->" as one; IBM Plex doesn't. */
export function arrows(text: string): string {
  return text.replace(/\s*->\s*/g, " → ");
}

// Why an assumed row is assumed, from the engine's note ("Pile length NOT ON DRAWINGS: 6 m used").
export function why(r: { note?: string; source?: string }): string {
  const text = r.note || r.source || "";
  if (!text || /^NOT ON DRAWINGS, assumed value/.test(text)) return "not on the drawings";
  // "NOT ON DRAWINGS: typical foundation assumed" reads as "Not on drawings: typical foundation assumed"
  return text.replace(/\s+/g, " ").replace(/NOT ON DRAWINGS/g, "not on drawings").replace(/^not/, "Not").trim();
}
