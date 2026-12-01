import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type {
  CreateSkillListingDto,
  MySkillsDto,
  SkillCategoryDto,
  SkillListingDto,
  SkillPageDto,
  SkillSearchQueryDto,
  UpdateSkillListingDto,
} from './dto/skills.dto.js';
import {
  groupListings,
  LISTING_SELECT,
  SKILL_SELECT,
} from './skill-listing.mapper.js';
import { MAX_LISTINGS_PER_USER, SkillsErrorCode } from './skills.errors.js';

/** Only skills that are active AND whose category is active can be searched or newly listed. */
const OFFERED_SKILL: Prisma.SkillWhereInput = {
  isActive: true,
  category: { isActive: true },
};

/**
 * Prisma turns `contains` into SQL `ILIKE '%text%'` without escaping, so "%" or "_"
 * typed by a user would act as wildcards. Escape them (and the escape character itself).
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * The global skill catalogue (read-only here) and each student's own
 * TEACH / LEARN listings. Students can never create, change or delete
 * global skills or categories - only their own listings.
 */
@Injectable()
export class SkillsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active categories in display order, with the number of active skills in each. */
  async listCategories(): Promise<SkillCategoryDto[]> {
    const rows = await this.prisma.skillCategory.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        icon: true,
        sortOrder: true,
        _count: { select: { skills: { where: { isActive: true } } } },
      },
    });
    return rows.map(({ _count, ...category }) => ({
      ...category,
      skillCount: _count.skills,
    }));
  }

  /** Searches active skills by name, optionally within one category, one page at a time. */
  async searchSkills(query: SkillSearchQueryDto): Promise<SkillPageDto> {
    const { search, categoryId, page, pageSize } = query;
    const where: Prisma.SkillWhereInput = {
      ...OFFERED_SKILL,
      ...(categoryId ? { categoryId } : {}),
      ...(search
        ? { name: { contains: escapeLike(search), mode: 'insensitive' } }
        : {}),
    };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.skill.count({ where }),
      this.prisma.skill.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: SKILL_SELECT,
      }),
    ]);
    return {
      items,
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /** The caller's listings, split into teaching and learning. */
  async getMySkills(userId: string): Promise<MySkillsDto> {
    const rows = await this.prisma.userSkill.findMany({
      where: { userId },
      select: LISTING_SELECT,
    });
    return groupListings(rows);
  }

  async addMySkill(
    userId: string,
    dto: CreateSkillListingDto,
  ): Promise<SkillListingDto> {
    const skill = await this.prisma.skill.findFirst({
      where: { id: dto.skillId, ...OFFERED_SKILL },
      select: { id: true },
    });
    if (!skill) {
      throw new NotFoundException({
        message: 'This skill does not exist or is no longer available.',
        code: SkillsErrorCode.SKILL_NOT_FOUND,
      });
    }

    const count = await this.prisma.userSkill.count({ where: { userId } });
    if (count >= MAX_LISTINGS_PER_USER) {
      throw new ConflictException({
        message: `You can list at most ${MAX_LISTINGS_PER_USER} skills. Remove one first.`,
        code: SkillsErrorCode.LISTING_LIMIT_REACHED,
      });
    }

    try {
      // Explicit field list: nothing from the request reaches the database unchecked.
      return await this.prisma.userSkill.create({
        data: {
          userId,
          skillId: skill.id,
          type: dto.type,
          level: dto.level,
          description: dto.description ?? null,
        },
        select: LISTING_SELECT,
      });
    } catch (error) {
      // The unique index (user, skill, type) is the real guard against duplicates, even under races.
      if ((error as { code?: unknown }).code === 'P2002') {
        throw new ConflictException({
          message:
            dto.type === 'TEACH'
              ? 'You already offer to teach this skill.'
              : 'You already want to learn this skill.',
          code: SkillsErrorCode.SKILL_ALREADY_LISTED,
        });
      }
      throw error;
    }
  }

  /** Changes level and/or description of one of the caller's listings. */
  async updateMySkill(
    userId: string,
    listingId: string,
    dto: UpdateSkillListingDto,
  ): Promise<SkillListingDto> {
    await this.findOwnListingOrThrow(userId, listingId);
    const data: Prisma.UserSkillUpdateInput = {};
    if (dto.level !== undefined) data.level = dto.level;
    if (dto.description !== undefined) data.description = dto.description;
    return this.prisma.userSkill.update({
      where: { id: listingId },
      data,
      select: LISTING_SELECT,
    });
  }

  /** Deletes one of the caller's listings. The global skill itself is never touched. */
  async removeMySkill(userId: string, listingId: string): Promise<void> {
    const { count } = await this.prisma.userSkill.deleteMany({
      where: { id: listingId, userId },
    });
    if (count === 0) throw this.listingNotFound();
  }

  private async findOwnListingOrThrow(
    userId: string,
    listingId: string,
  ): Promise<void> {
    // Someone else's listing gets the same 404 as a missing one: ids of other users' data are not confirmed.
    const listing = await this.prisma.userSkill.findFirst({
      where: { id: listingId, userId },
      select: { id: true },
    });
    if (!listing) throw this.listingNotFound();
  }

  private listingNotFound(): NotFoundException {
    return new NotFoundException({
      message: 'Skill listing not found.',
      code: SkillsErrorCode.LISTING_NOT_FOUND,
    });
  }
}
