import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** Brings the database schema up to date before the first request. */
export async function start() {
  if (!process.env.DATABASE_URL || process.env.DB_MIGRATE_ON_START === "0") return; // 0: run `npm run db:migrate` by hand
  // loaded from disk at run time, not bundled: it reads the .sql files next to it
  const file = pathToFileURL(join(process.cwd(), "db", "migrate.mjs")).href;
  const { migrate } = (await import(/* turbopackIgnore: true */ file)) as typeof import("./db/migrate.mjs");
  await migrate(process.env.DATABASE_URL, (msg: string, fields: object) =>
    console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg, ...fields })),
  );
}
