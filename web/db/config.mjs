// Where the database is, read from the environment. Two ways to say it:
//
//   DATABASE_URL=mysql://user:password@host:3306/database
//
// or the parts on their own, which is easier when the password has characters like @ # / in it
// (in a URL those must be percent-encoded):
//
//   DB_NAME, DB_USER, DB_PASSWORD, and if not the usual: DB_HOST (127.0.0.1), DB_PORT (3306)
//
// On Hostinger the names look like u123456789_carbon; the host is 127.0.0.1 for a site on the same plan.

/** mysql2 connection options, or null when no database is configured. */
export function dbConfig(env = process.env) {
  const url = env.DATABASE_URL?.trim();
  if (url) return { uri: url };
  const database = env.DB_NAME?.trim();
  const user = env.DB_USER?.trim();
  if (!database || !user) return null;
  return {
    host: env.DB_HOST?.trim() || "127.0.0.1",
    port: Number(env.DB_PORT) || 3306,
    user,
    password: env.DB_PASSWORD ?? "",
    database,
  };
}

/** A short reason a connection failed, safe to show: never the password or the full URL. */
export function dbProblem(err) {
  const code = err?.code ?? "";
  if (code === "ER_ACCESS_DENIED_ERROR") return "the database refused the user name or password";
  if (code === "ER_DBACCESS_DENIED_ERROR") return "this user is not allowed to use this database";
  if (code === "ER_BAD_DB_ERROR") return "no database with this name";
  if (code === "ECONNREFUSED") return "nothing is listening at this host and port";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "the host name was not found";
  if (code === "ETIMEDOUT") return "the database did not answer in time (remote access may be off)";
  if (code === "ERR_INVALID_URL") return "DATABASE_URL is not a valid address (a password with @ # / needs percent-encoding, or use DB_NAME, DB_USER, DB_PASSWORD)";
  return code ? `database error ${code}` : "database error";
}
