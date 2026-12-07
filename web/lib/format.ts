export const fmt = (n: number, d = 0) =>
  n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });

/** Signed change, "−1,234" or "+56", for carbon and money. */
export const signed = (n: number, digits = 0) => (n < 0 ? "−" : "+") + fmt(Math.abs(n), digits);

/** Signed Canadian dollars, "−$833 CAD" or "+$1,569 CAD": the prices on file are Canadian retail prices. */
export const money = (n: number) => `${n < 0 ? "−$" : "+$"}${fmt(Math.abs(n))} CAD`;
