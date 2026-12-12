import "server-only";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;

export async function hashSubAdminPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(String(password), salt, KEY_LENGTH, { N: 16384, r: 8, p: 1 });
  return `${salt.toString("hex")}:${Buffer.from(derived).toString("hex")}`;
}

export async function verifySubAdminPassword(password, stored) {
  if (typeof stored !== "string") return false;
  const [saltHex, hashHex, extra] = stored.split(":");
  if (extra !== undefined || !/^[a-f\d]{32}$/i.test(saltHex || "") || !/^[a-f\d]{128}$/i.test(hashHex || "")) return false;
  try {
    const expected = Buffer.from(hashHex, "hex");
    const actual = Buffer.from(await scrypt(String(password), Buffer.from(saltHex, "hex"), KEY_LENGTH, { N: 16384, r: 8, p: 1 }));
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
