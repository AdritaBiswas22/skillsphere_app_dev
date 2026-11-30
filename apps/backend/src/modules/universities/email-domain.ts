/**
 * University email-domain matching rules.
 *
 * Registration (Phase 3) will look up a student's university like this:
 *
 *   const domain = extractEmailDomain(email);
 *   const rules = await prisma.universityDomain.findMany({
 *     where: { domain: { in: domainCandidates(domain) }, isActive: true, university: { isActive: true } },
 *   });
 *   const match = findMatchingDomain(domain, rules); // -> rule with universityId, or null
 */

/** A registered university domain (the fields of UniversityDomain this logic needs). */
export interface DomainRule {
  domain: string;
  allowSubdomains: boolean;
}

/**
 * Returns the lower-case domain of an email address, or null if it does not
 * look like "local@host.tld".
 */
export function extractEmailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return null;
  const domain = email
    .slice(at + 1)
    .trim()
    .toLowerCase();
  const valid =
    domain.includes('.') &&
    !domain.startsWith('.') &&
    !domain.endsWith('.') &&
    !domain.includes('..');
  return valid ? domain : null;
}

/**
 * Domains that could match, most specific first. Single labels such as
 * "example" are never candidates.
 * "cs.northbridge.example" -> ["cs.northbridge.example", "northbridge.example"]
 */
export function domainCandidates(domain: string): string[] {
  const labels = domain.split('.');
  const candidates: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) {
    candidates.push(labels.slice(i).join('.'));
  }
  return candidates;
}

/**
 * Picks the rule that matches an email domain. An exact match always counts;
 * a parent domain counts only when its rule has allowSubdomains = true.
 * The most specific match wins.
 */
export function findMatchingDomain<T extends DomainRule>(
  emailDomain: string,
  rules: readonly T[],
): T | null {
  for (const candidate of domainCandidates(emailDomain)) {
    const rule = rules.find((r) => r.domain === candidate);
    if (rule && (candidate === emailDomain || rule.allowSubdomains)) {
      return rule;
    }
  }
  return null;
}
