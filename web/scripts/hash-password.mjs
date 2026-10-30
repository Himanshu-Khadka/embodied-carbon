// Make an AUTH_USERS entry: node scripts/hash-password.mjs <name> <password>
// Paste the printed line into AUTH_USERS in hPanel (comma between accounts).
import { randomBytes, scryptSync } from "node:crypto";

const [name, password] = process.argv.slice(2);
if (!name || !password) {
  console.error("usage: node scripts/hash-password.mjs <name> <password>");
  process.exit(1);
}
const salt = randomBytes(16).toString("hex");
console.log(`${name.toLowerCase()}:scrypt.${salt}.${scryptSync(password, salt, 32).toString("hex")}`);
