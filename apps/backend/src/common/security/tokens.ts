import { createHash, randomBytes } from 'node:crypto';

/**
 * Creates an unguessable token for links and refresh tokens.
 * 32 random bytes = 256 bits from the operating system's secure random
 * generator, encoded as URL-safe base64 (43 characters).
 */
export function generateSecureToken(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url');
}

/**
 * SHA-256 hex digest of a token. Only this digest is stored in the database,
 * so a database leak does not reveal usable tokens. A fast hash is fine here
 * (unlike passwords) because the tokens are long and random, so they cannot
 * be guessed by trying many values.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
