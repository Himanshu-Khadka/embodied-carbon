// The three signs that say who stands behind a number, as on a site's sign code:
// a square for what was read from the drawings (hollow when it was worked out from them),
// a circle for the builder's own answer, a triangle for a value still to confirm.
// Shape carries the meaning; colour only repeats it.

export type SignKind = "measured" | "inferred" | "confirmed" | "assumed";

const LABEL: Record<SignKind, string> = {
  measured: "read from the drawings",
  inferred: "worked out from the drawings",
  confirmed: "your answer",
  assumed: "to confirm",
};

export function Sign({ kind, label = false }: { kind: SignKind; label?: boolean }) {
  return (
    <svg className={`sign ${kind}`} width="12" height="12" viewBox="0 0 12 12" role={label ? "img" : undefined} aria-label={label ? LABEL[kind] : undefined} aria-hidden={label ? undefined : true}>
      {kind === "measured" && <rect x="1.5" y="1.5" width="9" height="9" />}
      {kind === "inferred" && <rect x="2.25" y="2.25" width="7.5" height="7.5" />}
      {kind === "confirmed" && <circle cx="6" cy="6" r="4.75" />}
      {kind === "assumed" && <path d="M6 1.4 11.2 10.6H.8z" />}
    </svg>
  );
}
