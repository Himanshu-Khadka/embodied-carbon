// MySQL / MariaDB connection pool. Where the database is comes from the environment (db/config.mjs):
// DATABASE_URL=mysql://user:password@host:3306/database, or DB_NAME + DB_USER + DB_PASSWORD.
// Every query goes through q()/one() with ? placeholders, never string-built SQL.

import { dbConfig, dbProblem } from "@/db/config.mjs";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";

let pool: Pool | null = null;

export function dbEnabled(): boolean {
  return dbConfig() !== null;
}

export function db(): Pool {
  if (!pool) {
    const config = dbConfig();
    if (!config) throw new Error("no database configured");
    pool = mysql.createPool({
      ...config,
      connectionLimit: Number(process.env.DATABASE_POOL ?? 5),
      timezone: "Z", // DATETIME columns hold UTC
      dateStrings: false,
      supportBigNumbers: true,
      bigNumberStrings: true, // BIGINT ids come back as strings, never rounded
    });
  }
  return pool;
}

type Param = string | number | boolean | Date | null | Buffer;

export async function q<T = RowDataPacket>(sql: string, params: Param[] = []): Promise<T[]> {
  const [rows] = await db().execute<RowDataPacket[]>(sql, params);
  return rows as T[];
}

export async function one<T = RowDataPacket>(sql: string, params: Param[] = []): Promise<T | null> {
  return (await q<T>(sql, params))[0] ?? null;
}

export async function run(sql: string, params: Param[] = []): Promise<ResultSetHeader> {
  const [res] = await db().execute<ResultSetHeader>(sql, params);
  return res;
}

export type DbStatus = { state: "off" } | { state: "ok"; migrations: number } | { state: "error"; problem: string };

/** Can we reach the database, and is the schema there? For the health check; never throws. */
export async function dbStatus(): Promise<DbStatus> {
  if (!dbEnabled()) return { state: "off" };
  try {
    const rows = await q<{ n: number }>("SELECT COUNT(*) AS n FROM schema_migrations");
    return { state: "ok", migrations: Number(rows[0]?.n ?? 0) };
  } catch (e) {
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return { state: "error", problem: "connected, but the tables are not made yet (restart the site)" };
    return { state: "error", problem: dbProblem(e) };
  }
}

/** For tests: close the pool so the process can exit. */
export async function closeDb() {
  await pool?.end();
  pool = null;
}
