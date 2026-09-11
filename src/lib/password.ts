import "server-only";
import crypto from "node:crypto";

/**
 * Passwords are stored as "salt:hash" (both hex), hash = scrypt(password, salt, 64).
 * The source of truth is the local backend's auth store (so it can be changed at
 * runtime); AUTH_PASSWORD_HASH is only the bootstrap value for the very first login.
 */

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPasswordHash(password: string, stored: string): boolean {
  const [salt, hash] = (stored || "").split(":");
  if (!salt || !hash) return false;
  let derived: Buffer;
  try {
    derived = crypto.scryptSync(password, salt, 64);
  } catch {
    return false;
  }
  const expected = Buffer.from(hash, "hex");
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}
