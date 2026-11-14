// MySQL / MariaDB connection pool. DATABASE_URL=mysql://user:password@host:3306/database
// Every query goes through q()/one() with ? placeholders, never string-built SQL.

import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";

let pool: Pool | null = null;

export function dbEnabled(): boolean {
  return !!process.env.DATABASE_URL;
}

export function db(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    pool = mysql.createPool({
      uri: url,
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

/** For tests: close the pool so the process can exit. */
export async function closeDb() {
  await pool?.end();
  pool = null;
}
