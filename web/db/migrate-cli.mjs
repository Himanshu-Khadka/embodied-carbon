// npm run db:migrate
import { dbProblem } from "./config.mjs";
import { migrate } from "./migrate.mjs";

migrate()
  .then((applied) => console.log(applied.length ? `applied ${applied.join(", ")}` : "database is up to date"))
  .catch((e) => {
    console.error(e.code ? dbProblem(e) : e.message);
    process.exit(1);
  });
