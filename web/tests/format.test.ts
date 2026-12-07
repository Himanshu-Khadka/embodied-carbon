import { describe, expect, it } from "vitest";
import { money } from "@/lib/format";

describe("money", () => {
  it("names the currency, since the prices on file are Canadian retail prices", () => {
    expect(money(-833)).toBe("−$833 CAD");
    expect(money(1569)).toMatch(/^\+\$1.569 CAD$/); // the thousands mark follows the reader's locale
  });
});
