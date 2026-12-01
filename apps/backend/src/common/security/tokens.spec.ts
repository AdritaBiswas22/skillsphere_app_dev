import { generateSecureToken, hashToken } from './tokens.js';

describe('secure tokens', () => {
  it('generates URL-safe tokens with 256 bits of randomness', () => {
    const token = generateSecureToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('never repeats', () => {
    const tokens = new Set(
      Array.from({ length: 1000 }, () => generateSecureToken()),
    );

    expect(tokens.size).toBe(1000);
  });

  it('hashes to a 64-character lower-case SHA-256 hex digest', () => {
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('gives the same hash for the same token and a different hash otherwise', () => {
    const token = generateSecureToken();

    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toBe(hashToken(generateSecureToken()));
    expect(hashToken(token)).not.toContain(token);
  });
});
