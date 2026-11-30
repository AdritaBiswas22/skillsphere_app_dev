import { hashPassword, verifyPassword } from './password-hash.js';

describe('password hashing (Argon2id)', () => {
  const password = 'correct horse battery staple';

  it('produces an Argon2id hash with the OWASP parameters', async () => {
    const hashed = await hashPassword(password);

    expect(hashed.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
  });

  it('never contains the plain-text password', async () => {
    const hashed = await hashPassword(password);

    expect(hashed).not.toContain(password);
  });

  it('uses a random salt, so the same password gives different hashes', async () => {
    const [a, b] = await Promise.all([
      hashPassword(password),
      hashPassword(password),
    ]);

    expect(a).not.toBe(b);
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const hashed = await hashPassword(password);

    await expect(verifyPassword(hashed, password)).resolves.toBe(true);
    await expect(verifyPassword(hashed, 'wrong password')).resolves.toBe(false);
  });
});
