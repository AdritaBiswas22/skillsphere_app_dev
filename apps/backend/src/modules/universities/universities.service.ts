import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  domainCandidates,
  extractEmailDomain,
  findMatchingDomain,
} from './email-domain.js';

export interface UniversityMatch {
  universityId: string;
  universityName: string;
  /** The registered domain that matched, e.g. "northbridge.example". */
  domain: string;
}

@Injectable()
export class UniversitiesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Finds the participating university that owns an email address's domain.
   * Only active domains of active universities count; a parent domain counts
   * only when it allows sub-domains (see email-domain.ts). Returns null when
   * the email does not belong to any participating university.
   */
  async findUniversityForEmail(email: string): Promise<UniversityMatch | null> {
    const emailDomain = extractEmailDomain(email);
    if (!emailDomain) return null;

    const rules = await this.prisma.universityDomain.findMany({
      where: {
        domain: { in: domainCandidates(emailDomain) },
        isActive: true,
        university: { isActive: true },
      },
      select: {
        domain: true,
        allowSubdomains: true,
        universityId: true,
        university: { select: { name: true } },
      },
    });

    const match = findMatchingDomain(emailDomain, rules);
    return match
      ? {
          universityId: match.universityId,
          universityName: match.university.name,
          domain: match.domain,
        }
      : null;
  }
}
