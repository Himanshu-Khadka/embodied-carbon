import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dbConfig, dbProblem } from "./db/config.mjs";

const say = (level: string, msg: string, fields: object = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields }));

/** Brings the database schema up to date before the first request. */
export async function start() {
  const config = dbConfig();
  if (!config || process.env.DB_MIGRATE_ON_START === "0") return; // 0: run `npm run db:migrate` by hand
  try {
    // loaded from disk at run time, not bundled: it reads the .sql files next to it
    const file = pathToFileURL(join(process.cwd(), "db", "migrate.mjs")).href;
    const { migrate } = (await import(/* turbopackIgnore: true */ file)) as typeof import("./db/migrate.mjs");
    await migrate(config, (msg: string, fields: object) => say("info", msg, fields));
  } catch (e) {
    // Keep the site up so /api/health can say what is wrong; sign-in fails until the database answers.
    say("error", "database not ready at start", { problem: (e as { code?: string }).code ? dbProblem(e) : (e as Error).message });
  }
}
