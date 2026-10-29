import { describe, expect, it } from "vitest";
import { families, parts } from "@/lib/carbon";
import { familyOf } from "@/lib/families";
import { report } from "./fixture";

describe("material families", () => {
  it("sorts engine material ids into families", () => {
    const f = (m: string) => familyOf(m).id;
    expect(f("concrete")).toBe("concrete");
    expect(f("gravel_base")).toBe("concrete");
    expect(f("softwood_lumber")).toBe("wood");
    expect(f("i_joist")).toBe("wood");
    expect(f("xps_insulation")).toBe("insulation");
    expect(f("cellulose_dense_pack")).toBe("insulation");
    expect(f("pvc_window_casement")).toBe("windows");
    expect(f("glass_mat_gypsum_sheathing")).toBe("gypsum");
    expect(f("fibre_cement_cladding")).toBe("cladding");
    expect(f("steel_roofing")).toBe("steel");
    expect(f("rebar")).toBe("steel");
    expect(f("benchmark")).toBe("estimate");
    expect(f("something_new")).toBe("other");
  });

  it("splits each part by family and keeps totals", () => {
    const r = report();
    const kg = r.boq.map((x) => x.kgco2e);
    const p = parts(r, kg);
    expect(p.map((x) => x.name)).toEqual(["Concrete", "Steel", "Insulation"]);
    expect(p.reduce((a, x) => a + x.kg, 0)).toBeCloseTo(1600);
    expect(p[0].segments[0].family.id).toBe("concrete");
    expect(families(r, kg)[0]).toMatchObject({ kg: 1000, rows: [0] });
  });
});
