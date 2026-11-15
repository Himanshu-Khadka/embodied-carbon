import { describe, expect, it } from "vitest";
import { dbConfig, dbProblem } from "@/db/config.mjs";

describe("database settings", () => {
  it("is off with nothing set", () => {
    expect(dbConfig({})).toBeNull();
    expect(dbConfig({ DB_PASSWORD: "x" })).toBeNull();
  });

  it("takes a URL", () => {
    expect(dbConfig({ DATABASE_URL: " mysql://u:p@h:3306/d " })).toEqual({ uri: "mysql://u:p@h:3306/d" });
  });

  it("takes the parts, password as typed", () => {
    expect(dbConfig({ DB_NAME: "u1_carbon", DB_USER: "u1_app", DB_PASSWORD: "p@ss#/w" })).toEqual({
      host: "127.0.0.1",
      port: 3306,
      user: "u1_app",
      password: "p@ss#/w",
      database: "u1_carbon",
    });
    expect(dbConfig({ DB_NAME: "d", DB_USER: "u", DB_HOST: "db.example", DB_PORT: "3307" })).toMatchObject({ host: "db.example", port: 3307 });
  });

  it("the URL wins when both are set", () => {
    expect(dbConfig({ DATABASE_URL: "mysql://a", DB_NAME: "d", DB_USER: "u" })).toEqual({ uri: "mysql://a" });
  });

  it("explains failures without the secret", () => {
    const err = Object.assign(new Error("Access denied for user 'u1_app'@'localhost' (using password: YES)"), { code: "ER_ACCESS_DENIED_ERROR" });
    expect(dbProblem(err)).toBe("the database refused the user name or password");
    expect(dbProblem({ code: "ECONNREFUSED" })).toMatch(/listening/);
    expect(dbProblem(new Error("x"))).toBe("database error");
  });
});
