// Password hashing with scrypt (built into Node, memory-hard, OWASP-recommended settings).
// Stored as scrypt2.<log2 N>.<r>.<p>.<salt>.<hash> so the cost can be raised later:
// verify() reports when a stored hash uses older settings, and sign-in re-hashes it.
// The old env-login format scrypt.<salt>.<hash> (N = 2^14) still verifies.

import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

const LOG_N = 17; // N = 131072, r = 8: 128 MiB and ~0.3 s per hash (OWASP minimum)
const R = 8;
const P = 1;
const KEYLEN = 32;

function scrypt(password: string, salt: string, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize("NFKC"), salt, keylen, { ...opts, maxmem: 256 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

export async function hash(password: string, logN = LOG_N): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = await scrypt(password, salt, KEYLEN, { N: 2 ** logN, r: R, p: P });
  return `scrypt2.${logN}.${R}.${P}.${salt}.${key.toString("hex")}`;
}

/** { ok, stale }: stale = right password but hashed with older settings. */
export async function verify(password: string, stored: string): Promise<{ ok: boolean; stale: boolean }> {
  const parts = stored.split(/[.$]/);
  let opts: ScryptOptions;
  let salt: string;
  let want: Buffer;
  if (parts[0] === "scrypt2" && parts.length === 6) {
    const [, logN, r, p] = parts.map(Number);
    if (!(logN >= 10 && logN <= 20 && r >= 1 && r <= 32 && p >= 1 && p <= 16)) return { ok: false, stale: false };
    opts = { N: 2 ** logN, r, p };
    salt = parts[4];
    want = Buffer.from(parts[5], "hex");
  } else if (parts[0] === "scrypt" && parts.length === 3) {
    opts = { N: 2 ** 14, r: 8, p: 1 };
    salt = parts[1];
    want = Buffer.from(parts[2], "hex");
  } else {
    return { ok: false, stale: false };
  }
  if (!salt || want.length < 16) return { ok: false, stale: false };
  const got = await scrypt(password, salt, want.length, opts);
  const ok = timingSafeEqual(got, want);
  return { ok, stale: ok && !(parts[0] === "scrypt2" && Number(parts[1]) >= LOG_N && Number(parts[2]) >= R) };
}

let dummy: Promise<string> | null = null;
/** Spend the same time as a real check when the email is unknown, so timing doesn't reveal accounts. */
export async function verifyNobody(password: string): Promise<void> {
  dummy ??= hash("not-a-real-password");
  await verify(password, await dummy);
}

const COMMON = new Set(
  "password password1 password123 1234567890 12345678910 qwertyuiop qwerty123 iloveyou123 letmein123 welcome123 admin12345 abc1234567 passw0rd123 1q2w3e4r5t 1qaz2wsx3edc changeme123 football123 baseball123 monkey12345 dragon12345 sunshine123 princess123 trustno1234 carbonledger".split(
    " ",
  ),
);

/** A reason the password is not acceptable, or null. NIST 800-63B: length over complexity rules. */
export function weakPassword(password: string, email = "", name = ""): string | null {
  if (password.length < 10) return "Use at least 10 characters.";
  if (password.length > 200) return "Use at most 200 characters.";
  const low = password.toLowerCase();
  if (COMMON.has(low)) return "That password is too common.";
  if (/^(.)\1+$/.test(password)) return "That password is too easy to guess.";
  const local = email.split("@")[0]?.toLowerCase();
  if ((local && local.length >= 4 && low.includes(local)) || (name.length >= 4 && low.includes(name.toLowerCase())))
    return "Don't use your name or email in the password.";
  return null;
}
