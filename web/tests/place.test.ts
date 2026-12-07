import { describe, expect, it } from "vitest";
import { loginUrl, placeOf, urlOf } from "@/lib/place";

describe("where the reader is, kept in the address", () => {
  it("reads a saved project or a sample from the address", () => {
    expect(placeOf("?project=104")).toEqual({ project: "104" });
    expect(placeOf("sample=AB_ADU_01")).toEqual({ sample: "AB_ADU_01" });
    expect(placeOf("")).toEqual({});
  });

  it("ignores anything that is not a project number or a sample name", () => {
    expect(placeOf("?project=../etc")).toEqual({});
    expect(placeOf("?sample=a/b")).toEqual({});
    expect(placeOf("?project=")).toEqual({});
  });

  it("writes the address back the same way", () => {
    expect(urlOf({ project: "104" })).toBe("/?project=104");
    expect(urlOf({ sample: "AB_ADU_01" })).toBe("/?sample=AB_ADU_01");
    expect(urlOf({})).toBe("/");
    expect(placeOf(urlOf({ project: "7" }).slice(1))).toEqual({ project: "7" });
  });

  it("sends a signed-out reader to sign in and back to the same report", () => {
    expect(loginUrl("/", "")).toBe("/login");
    expect(loginUrl("/", "?project=5")).toBe("/login?next=%2F%3Fproject%3D5");
    expect(loginUrl("/settings", "")).toBe("/login?next=%2Fsettings");
  });
});
