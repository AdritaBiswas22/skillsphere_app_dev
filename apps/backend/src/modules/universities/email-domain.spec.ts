import {
  domainCandidates,
  extractEmailDomain,
  findMatchingDomain,
} from './email-domain.js';

describe('extractEmailDomain', () => {
  it('returns the lower-case domain', () => {
    expect(extractEmailDomain('Ana.Silva@Student.Northbridge.Example')).toBe(
      'student.northbridge.example',
    );
  });

  it.each([
    'no-at-sign',
    '@northbridge.example',
    'ana@',
    'ana@localhost',
    'ana@.example',
    'ana@a..example',
  ])('rejects %s', (email) => {
    expect(extractEmailDomain(email)).toBeNull();
  });
});

describe('domainCandidates', () => {
  it('lists the domain and each parent, never a bare top-level label', () => {
    expect(domainCandidates('cs.student.northbridge.example')).toEqual([
      'cs.student.northbridge.example',
      'student.northbridge.example',
      'northbridge.example',
    ]);
  });
});

describe('findMatchingDomain', () => {
  const rules = [
    {
      domain: 'northbridge.example',
      allowSubdomains: true,
      universityId: 'nbu',
    },
    {
      domain: 'riverside-arts.example',
      allowSubdomains: false,
      universityId: 'rca',
    },
  ];

  it('matches an exact domain', () => {
    expect(
      findMatchingDomain('riverside-arts.example', rules)?.universityId,
    ).toBe('rca');
  });

  it('matches a sub-domain when the parent allows sub-domains', () => {
    expect(
      findMatchingDomain('maths.northbridge.example', rules)?.universityId,
    ).toBe('nbu');
  });

  it('does not match a sub-domain when the parent forbids sub-domains', () => {
    expect(findMatchingDomain('fake.riverside-arts.example', rules)).toBeNull();
  });

  it('does not match unknown or look-alike domains', () => {
    expect(findMatchingDomain('unknown.example', rules)).toBeNull();
    expect(findMatchingDomain('northbridge.example.evil', rules)).toBeNull();
    expect(findMatchingDomain('notnorthbridge.example', rules)).toBeNull();
  });
});
