// Database migrations: runs every db/migrations/NNN_name.sql not yet applied, in order,
// and records each in schema_migrations. Shipped migrations are never edited; a change is a new file.
//
//   npm run db:migrate            (needs DATABASE_URL, or DB_NAME + DB_USER + DB_PASSWORD)
//
// The web server also runs this on start (instrumentation.ts). A database lock stops two
// servers from migrating at once.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { dbConfig, dbProblem } from "./config.mjs";

// run from the web/ folder (npm scripts and `npm start` both do); the server bundle has no file path of its own
const DIR = process.env.MIGRATIONS_DIR || join(process.cwd(), "db", "migrations");

export async function migrate(target = dbConfig(), log = (msg, f) => console.log(JSON.stringify({ msg, ...f }))) {
  const config = typeof target === "string" ? { uri: target } : target;
  if (!config) throw new Error("no database configured: set DATABASE_URL, or DB_NAME, DB_USER and DB_PASSWORD");
  const conn = await mysql.createConnection({ ...config, multipleStatements: true });
  try {
    const [[lock]] = await conn.query("SELECT GET_LOCK('carbon_ledger_migrate', 60) AS ok");
    if (!lock.ok) throw new Error("another server is migrating; try again");
    await conn.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) NOT NULL PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB",
    );
    const [rows] = await conn.query("SELECT version FROM schema_migrations");
    const done = new Set(rows.map((r) => r.version));
    const files = (await readdir(DIR)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
    const applied = [];
    for (const file of files) {
      const version = file.replace(/\.sql$/, "");
      if (done.has(version)) continue;
      // MySQL commits each CREATE/ALTER on its own, so a failed file can leave part of it applied.
      // Keep each migration small, and test it on a copy first.
      await conn.query(await readFile(join(DIR, file), "utf8"));
      await conn.query("INSERT INTO schema_migrations (version) VALUES (?)", [version]);
      applied.push(version);
      log("migration applied", { version });
    }
    await conn.query("SELECT RELEASE_LOCK('carbon_ledger_migrate')");
    return applied;
  } finally {
    await conn.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  migrate()
    .then((applied) => console.log(applied.length ? `applied ${applied.join(", ")}` : "database is up to date"))
    .catch((e) => {
      console.error(e.code ? dbProblem(e) : e.message);
      process.exit(1);
    });
}
