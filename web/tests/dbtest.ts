// Helpers for tests that need a real MySQL/MariaDB. They run only when TEST_DATABASE_URL is set
// (CI starts a MySQL service; locally: docker run -e MYSQL_ROOT_PASSWORD=pw -e MYSQL_DATABASE=test -p 3306:3306 mysql:8.4).
import mysql from "mysql2/promise";
import { vi } from "vitest";
import { migrate } from "@/db/migrate.mjs";
import { closeDb } from "@/lib/db";

export const TEST_DB = process.env.TEST_DATABASE_URL ?? "";

/** Empty database with every migration applied. */
export async function freshDb() {
  vi.stubEnv("DATABASE_URL", TEST_DB);
  const conn = await mysql.createConnection({ uri: TEST_DB, multipleStatements: true });
  const [tables] = await conn.query<mysql.RowDataPacket[]>("SHOW TABLES");
  const names = tables.map((t) => Object.values(t)[0] as string);
  if (names.length) await conn.query(`SET FOREIGN_KEY_CHECKS = 0; DROP TABLE ${names.map((n) => `\`${n}\``).join(", ")}; SET FOREIGN_KEY_CHECKS = 1;`);
  await conn.end();
  await migrate(TEST_DB, () => {});
}

export async function done() {
  await closeDb();
}

let n = 0;
/** A JSON request as the browser sends it, from its own IP so rate limits don't spill between tests. */
export function req(path: string, body?: unknown, opts: { cookie?: string; ip?: string; method?: string } = {}) {
  const headers: Record<string, string> = {
    origin: "http://app",
    host: "app",
    "x-forwarded-for": opts.ip ?? `10.0.0.${++n}`,
    "content-type": "application/json",
  };
  if (opts.cookie) headers.cookie = `cl_session=${opts.cookie}`;
  return new Request(`http://app${path}`, {
    method: opts.method ?? (body === undefined ? "GET" : "POST"),
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** The session token a response set, if any. */
export function setCookie(res: Response): string | null {
  const m = (res.headers.get("set-cookie") ?? "").match(/cl_session=([^;]*)/);
  return m && m[1] ? decodeURIComponent(m[1]) : null;
}
