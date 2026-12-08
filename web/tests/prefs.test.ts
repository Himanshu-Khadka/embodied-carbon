import { describe, expect, it } from "vitest";
import { profileOf, readPrefs } from "@/lib/prefs";
import { byRelevance, checkTargets } from "@/lib/targets";

describe("the builder's usual build", () => {
  it("becomes the engine's builder profile", () => {
    expect(profileOf({ pile_length_m: 7.5, pile_helices: 2, pile_helix_mm: 406, build: { roofing: "asphalt_shingles", cladding: "vinyl_siding" } })).toEqual({
      name: "your usual build",
      pile_length_m: 7.5,
      piles: { all: { helices: 2, helix_mm: 406 } },
      roofing: "asphalt_shingles",
      cladding: "vinyl_siding",
    });
  });

  it("sends nothing when nothing is set", () => {
    expect(profileOf({ jurisdiction: "Texas", limits: [] })).toBeNull();
  });

  it("keeps a region the engine has factors for and drops any other", () => {
    expect(readPrefs(JSON.stringify({ region: "US" }))).toEqual({ region: "US" });
    expect(readPrefs(JSON.stringify({ region: "MARS" }))).toEqual({});
  });

  it("drops stored defaults that name a product the engine does not know", () => {
    expect(readPrefs(JSON.stringify({ build: { roofing: "gold_leaf" } }))).toEqual({});
    expect(readPrefs(JSON.stringify({ jurisdiction: "Bavaria", build: { roofing: "steel_roofing" } }))).toEqual({ jurisdiction: "Bavaria", build: { roofing: "steel_roofing" } });
  });
});

describe("the builder's own limits", () => {
  const own = [{ place: "Bavaria", name: "Client brief", scope: "A1-A3" as const, limit: 180 }, { place: "Denver", scope: "A1-C4" as const, limit: 300 }];

  it("are checked like the limits on file", () => {
    const [a, b] = checkTargets(20000, 33000, 100, own);
    expect([a.target.place, a.target.name, a.value, a.meets, a.margin]).toEqual(["Bavaria", "Client brief", 200, false, -20]);
    expect([b.target.place, b.value, b.meets]).toEqual(["Denver", 330, false]);
    expect(checkTargets(20000, 33000, 100).some((r) => r.target.own)).toBe(false);
  });

  it("come first whatever the jurisdiction", () => {
    const { local } = byRelevance(checkTargets(20000, 33000, 100, own), "Ontario");
    expect(local.map((r) => r.target.place)).toEqual(["Bavaria", "Denver", "Toronto"]);
  });
});
