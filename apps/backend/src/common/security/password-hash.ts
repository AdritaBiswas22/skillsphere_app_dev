import { hash, verify } from '@node-rs/argon2';

/**
 * Argon2id parameters, following the OWASP Password Storage Cheat Sheet
 * minimum recommendation: 19 MiB memory, 2 iterations, 1 degree of parallelism.
 * (The library's own defaults use only 4 MiB, so we set them explicitly.)
 *
 * Argon2id is the library's default algorithm. A unit test asserts every hash
 * starts with `$argon2id$`, and the database rejects anything else via the
 * `users_password_hash_argon2id` CHECK constraint.
 */
export const PASSWORD_HASH_OPTIONS = {
  memoryCost: 19_456, // KiB (19 MiB)
  timeCost: 2,
  parallelism: 1,
} as const;

/** Hashes a plain-text password. The result is safe to store; the input is not. */
export function hashPassword(plainText: string): Promise<string> {
  return hash(plainText, PASSWORD_HASH_OPTIONS);
}

/** Checks a plain-text password against a stored Argon2id hash. */
export function verifyPassword(
  passwordHash: string,
  plainText: string,
): Promise<boolean> {
  return verify(passwordHash, plainText);
}
