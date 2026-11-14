export const fmt = (n: number, d = 0) =>
  n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });

/** Signed change, "−1,234" or "+56", for carbon and money. */
export const signed = (n: number, digits = 0) => (n < 0 ? "−" : "+") + fmt(Math.abs(n), digits);

/** Signed dollars, "−$833" or "+$1,569". */
export const money = (n: number) => (n < 0 ? "−$" : "+$") + fmt(Math.abs(n));
