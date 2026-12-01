import { passwordProblems } from './password-policy.js';

describe('passwordProblems', () => {
  it('accepts a long password with letters and a number or symbol', () => {
    expect(passwordProblems('blue-river-lantern')).toEqual([]);
    expect(passwordProblems('correct horse 42 battery')).toEqual([]);
    expect(passwordProblems('ঢাকা-নদী-২০২৬-সূর্য')).toEqual([]); // non-Latin letters work too
  });

  it('rejects passwords shorter than 12 characters', () => {
    expect(passwordProblems('short-pw1')).toContain(
      'must be at least 12 characters long',
    );
  });

  it('rejects passwords longer than 128 characters', () => {
    expect(passwordProblems(`a1${'x'.repeat(130)}`)).toContain(
      'must be at most 128 characters long',
    );
  });

  it('requires at least one letter', () => {
    expect(passwordProblems('1234567890123')).toContain(
      'must contain at least one letter',
    );
  });

  it('requires at least one number or symbol', () => {
    expect(passwordProblems('onlylettershere')).toContain(
      'must contain at least one number or symbol',
    );
  });

  it('rejects very common passwords regardless of case', () => {
    expect(passwordProblems('Password1234')).toContain(
      'is too common - choose something less predictable',
    );
  });

  it('rejects a password containing the email name', () => {
    expect(
      passwordProblems('maya.fernandes-2026!', {
        email: 'maya.fernandes@student.northbridge.example',
      }),
    ).toContain('must not contain your email name');
  });

  it('lists every problem at once', () => {
    expect(passwordProblems('abc')).toEqual([
      'must be at least 12 characters long',
      'must contain at least one number or symbol',
    ]);
  });
});
