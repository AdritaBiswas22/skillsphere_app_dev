import { Injectable } from '@nestjs/common';
import type {
  Prisma,
  ProficiencyLevel,
} from '../../generated/prisma/client.js';
import { escapeLike } from '../../common/utils/escape-like.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { VISIBLE_STUDENT_WHERE } from '../profiles/visibility.js';
import { OFFERED_SKILL_WHERE } from '../skills/skill-listing.mapper.js';
import type {
  MatchDto,
  MatchPageDto,
  MatchQueryDto,
  StudentPageDto,
  StudentSearchQueryDto,
} from './dto/discovery.dto.js';
import {
  explainMatch,
  LEVEL_RANK,
  matchCountSql,
  matchPageSql,
  type ViewerListing,
} from './matching.js';
import { CARD_SELECT, toStudentCard } from './student-card.mapper.js';

/** Levels at or above [min], e.g. ADVANCED -> [ADVANCED, EXPERT]. */
export function levelsAtLeast(min: ProficiencyLevel): ProficiencyLevel[] {
  return (Object.keys(LEVEL_RANK) as ProficiencyLevel[]).filter(
    (level) => LEVEL_RANK[level] >= LEVEL_RANK[min],
  );
}

const totalPages = (total: number, pageSize: number) =>
  Math.ceil(total / pageSize);

/**
 * Finding other students: browse/search with filters, and ranked matches.
 * Results only ever contain students who pass the shared visibility rule
 * (visibility.ts), never the viewer, and only public card fields.
 */
@Injectable()
export class DiscoveryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Builds the WHERE clause for browse/search. Exported logic is unit-tested. */
  buildStudentWhere(
    viewerId: string,
    query: StudentSearchQueryDto,
  ): Prisma.UserWhereInput {
    const and: Prisma.UserWhereInput[] = [
      VISIBLE_STUDENT_WHERE,
      { id: { not: viewerId } },
    ];

    if (query.universityId) and.push({ universityId: query.universityId });

    if (query.q) {
      const contains = {
        contains: escapeLike(query.q),
        mode: 'insensitive',
      } as const;
      and.push({
        OR: [
          { profile: { is: { displayName: contains } } },
          { profile: { is: { headline: contains } } },
          { profile: { is: { fieldOfStudy: contains } } },
          {
            skills: {
              some: { skill: { ...OFFERED_SKILL_WHERE, name: contains } },
            },
          },
        ],
      });
    }

    // Skill, category, type and level all describe ONE listing, so they go
    // into a single `some` (e.g. "teaches Python at ADVANCED+", not "teaches
    // Python, and has some other ADVANCED listing").
    if (query.skillId || query.categoryId || query.type || query.minLevel) {
      and.push({
        skills: {
          some: {
            ...(query.type ? { type: query.type } : {}),
            ...(query.skillId ? { skillId: query.skillId } : {}),
            ...(query.minLevel
              ? { level: { in: levelsAtLeast(query.minLevel) } }
              : {}),
            skill: {
              ...OFFERED_SKILL_WHERE,
              ...(query.categoryId ? { categoryId: query.categoryId } : {}),
            },
          },
        },
      });
    }

    return { AND: and };
  }

  async searchStudents(
    viewerId: string,
    query: StudentSearchQueryDto,
  ): Promise<StudentPageDto> {
    const where = this.buildStudentWhere(viewerId, query);
    const orderBy: Prisma.UserOrderByWithRelationInput[] =
      query.sort === 'newest'
        ? [{ createdAt: 'desc' }, { id: 'asc' }]
        : [{ profile: { displayName: 'asc' } }, { id: 'asc' }];

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: CARD_SELECT,
      }),
    ]);

    return {
      items: rows.map(toStudentCard),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: totalPages(total, query.pageSize),
    };
  }

  /**
   * Ranked suggestions for the viewer. Ranking and paging happen in one SQL
   * query (matching.ts); the page's students are then loaded with the normal
   * public card select and explained.
   */
  async findMatches(
    viewerId: string,
    query: MatchQueryDto,
  ): Promise<MatchPageDto> {
    const viewer = await this.prisma.user.findUnique({
      where: { id: viewerId },
      select: {
        universityId: true,
        skills: {
          where: { skill: OFFERED_SKILL_WHERE },
          select: {
            type: true,
            level: true,
            skill: {
              select: {
                id: true,
                name: true,
                category: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });

    const listings: ViewerListing[] = (viewer?.skills ?? []).map((l) => ({
      skillId: l.skill.id,
      name: l.skill.name,
      type: l.type,
      level: l.level,
      category: l.skill.category,
    }));
    const basis = {
      learningSkills: listings.filter((l) => l.type === 'LEARN').length,
      teachingSkills: listings.filter((l) => l.type === 'TEACH').length,
    };
    const emptyPage = (total: number): MatchPageDto => ({
      items: [],
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: totalPages(total, query.pageSize),
      basis,
    });
    if (!viewer || listings.length === 0) return emptyPage(0);

    const [ranked, counted] = await Promise.all([
      this.prisma.$queryRaw<{ id: string; score: number }[]>(
        matchPageSql(
          viewerId,
          query.direction,
          query.pageSize,
          (query.page - 1) * query.pageSize,
        ),
      ),
      this.prisma.$queryRaw<{ total: number }[]>(
        matchCountSql(viewerId, query.direction),
      ),
    ]);
    const total = Number(counted[0]?.total ?? 0);
    if (ranked.length === 0) return emptyPage(total);

    const rows = await this.prisma.user.findMany({
      // Re-checking visibility here too: a student who hid their profile a
      // moment ago must not appear even if the ranking query just saw them.
      where: {
        AND: [VISIBLE_STUDENT_WHERE, { id: { in: ranked.map((r) => r.id) } }],
      },
      select: CARD_SELECT,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));

    const items: MatchDto[] = [];
    for (const { id, score } of ranked) {
      const row = byId.get(id);
      if (!row) continue;
      const card = toStudentCard(row);
      const explanation = explainMatch(
        { universityId: viewer.universityId, listings },
        {
          universityId: row.universityId,
          universityName: row.university?.name ?? null,
          teaching: card.teaching,
          learning: card.learning,
        },
      );
      items.push({
        student: card,
        score: Number(score),
        mutual: explanation.mutual,
        reasons: explanation.reasons,
      });
    }

    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: totalPages(total, query.pageSize),
      basis,
    };
  }
}
