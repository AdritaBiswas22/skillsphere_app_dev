/**
 * SkillSphere password rules, in one place.
 *
 * Based on NIST SP 800-63B guidance: length matters most, very common
 * passwords are blocked, and there is no forced mix of upper/lower case.
 *  - 12 to 128 characters (the upper limit protects the server from
 *    deliberately huge inputs to the slow Argon2id hash)
 *  - at least one letter and at least one number or symbol
 *  - not a well-known common password
 *  - must not contain the name part of the user's email address
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/** Very common passwords (lower-case) that meet the length rule but are guessed first by attackers. */
const COMMON_PASSWORDS = new Set([
  'password1234',
  'password12345',
  'password123456',
  'passw0rd1234',
  'password1234!',
  'qwerty123456',
  'qwertyuiop123',
  'qwertyuiop12',
  '123456789abc',
  'abc123456789',
  'iloveyou1234',
  'letmein12345',
  'welcome12345',
  'welcome@1234',
  'admin1234567',
  'changeme1234',
  'football1234',
  'baseball1234',
  'sunshine1234',
  'princess1234',
  'monkey123456',
  'dragon123456',
  'trustno1trustno1',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  'zaq12wsxcde3',
  'asdfghjkl123',
  'skillsphere1',
  'skillsphere123',
  'skillsphere2026',
]);

export interface PasswordContext {
  /** The account's email; its name part must not appear in the password. */
  email?: string;
}

/**
 * Returns the problems with a password as readable sentence fragments,
 * e.g. ["must be at least 12 characters long"]. An empty list means the
 * password is acceptable.
 */
export function passwordProblems(
  password: string,
  context: PasswordContext = {},
): string[] {
  const problems: string[] = [];
  const length = Array.from(password).length;

  if (length < PASSWORD_MIN_LENGTH) {
    problems.push(`must be at least ${PASSWORD_MIN_LENGTH} characters long`);
  }
  if (length > PASSWORD_MAX_LENGTH) {
    problems.push(`must be at most ${PASSWORD_MAX_LENGTH} characters long`);
  }
  if (!/\p{L}/u.test(password)) {
    problems.push('must contain at least one letter');
  }
  if (!/[^\p{L}]/u.test(password)) {
    problems.push('must contain at least one number or symbol');
  }
  if (/^(.)\1+$/u.test(password)) {
    problems.push('must not be a single repeated character');
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    problems.push('is too common - choose something less predictable');
  }

  const localPart = context.email?.split('@')[0]?.toLowerCase() ?? '';
  if (localPart.length >= 3 && password.toLowerCase().includes(localPart)) {
    problems.push('must not contain your email name');
  }

  return problems;
}
