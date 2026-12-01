import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { MAX_LISTINGS_PER_USER, SkillsErrorCode } from './skills.errors.js';
import { SkillsService } from './skills.service.js';

const USER_ID = '01900000-0000-7000-8000-000000000001';
const LISTING_ID = '01900000-0000-7000-8000-0000000000aa';
const SKILL_ID = '01900000-0000-7000-8000-0000000000bb';

function skill(name: string) {
  return {
    id: SKILL_ID,
    name,
    slug: name.toLowerCase(),
    description: null,
    category: { id: 'c1', name: 'Tech', slug: 'tech' },
  };
}

function listing(type: 'TEACH' | 'LEARN', name: string) {
  return {
    id: `${type}-${name}`,
    type,
    level: 'INTERMEDIATE',
    description: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    skill: skill(name),
  };
}

function createPrismaMock() {
  return {
    skillCategory: { findMany: vi.fn() },
    skill: { count: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
    userSkill: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
}

async function expectHttpError(
  promise: Promise<unknown>,
  type: new (...args: never[]) => Error,
  code: string,
) {
  const error = await promise.then(
    () => {
      throw new Error('expected the call to fail');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(type);
  expect(
    (error as { getResponse(): { code: string } }).getResponse().code,
  ).toBe(code);
}

describe('SkillsService', () => {
  let prisma: ReturnType<typeof createPrismaMock>;
  let service: SkillsService;

  beforeEach(() => {
    prisma = createPrismaMock();
    service = new SkillsService(prisma as unknown as PrismaService);
  });

  describe('listCategories', () => {
    it('returns active categories in display order with their active-skill count', async () => {
      prisma.skillCategory.findMany.mockResolvedValue([
        {
          id: 'c1',
          name: 'Tech',
          slug: 'tech',
          description: null,
          icon: 'code',
          sortOrder: 1,
          _count: { skills: 4 },
        },
      ]);

      const result = await service.listCategories();

      expect(result).toEqual([
        {
          id: 'c1',
          name: 'Tech',
          slug: 'tech',
          description: null,
          icon: 'code',
          sortOrder: 1,
          skillCount: 4,
        },
      ]);
      const args = prisma.skillCategory.findMany.mock.calls[0][0];
      expect(args.where).toEqual({ isActive: true });
      expect(args.orderBy).toEqual([{ sortOrder: 'asc' }, { name: 'asc' }]);
      expect(args.select._count).toEqual({
        select: { skills: { where: { isActive: true } } },
      });
    });
  });

  describe('searchSkills', () => {
    it('filters by active skill + category, case-insensitive name and category id', async () => {
      prisma.skill.count.mockResolvedValue(0);
      prisma.skill.findMany.mockResolvedValue([]);

      await service.searchSkills({
        search: 'py',
        categoryId: 'c1',
        page: 1,
        pageSize: 20,
      });

      const where = prisma.skill.count.mock.calls[0][0].where;
      expect(where).toEqual({
        isActive: true,
        category: { isActive: true },
        categoryId: 'c1',
        name: { contains: 'py', mode: 'insensitive' },
      });
      expect(prisma.skill.findMany.mock.calls[0][0].where).toEqual(where);
    });

    it('escapes LIKE wildcards in the search text', async () => {
      prisma.skill.count.mockResolvedValue(0);
      prisma.skill.findMany.mockResolvedValue([]);

      await service.searchSkills({
        search: '50%_off\\',
        page: 1,
        pageSize: 20,
      });

      expect(prisma.skill.count.mock.calls[0][0].where.name).toEqual({
        contains: '50\\%\\_off\\\\',
        mode: 'insensitive',
      });
    });

    it('omits search and category filters when not given', async () => {
      prisma.skill.count.mockResolvedValue(0);
      prisma.skill.findMany.mockResolvedValue([]);

      await service.searchSkills({ page: 1, pageSize: 20 });

      expect(prisma.skill.count.mock.calls[0][0].where).toEqual({
        isActive: true,
        category: { isActive: true },
      });
    });

    it('paginates with skip/take and reports totals', async () => {
      prisma.skill.count.mockResolvedValue(26);
      prisma.skill.findMany.mockResolvedValue([skill('Rust')]);

      const result = await service.searchSkills({ page: 3, pageSize: 10 });

      expect(prisma.skill.findMany.mock.calls[0][0]).toMatchObject({
        skip: 20,
        take: 10,
      });
      expect(result).toEqual({
        items: [skill('Rust')],
        page: 3,
        pageSize: 10,
        total: 26,
        totalPages: 3,
      });
    });

    it('returns zero pages for no results', async () => {
      prisma.skill.count.mockResolvedValue(0);
      prisma.skill.findMany.mockResolvedValue([]);

      const result = await service.searchSkills({ page: 1, pageSize: 20 });

      expect(result.totalPages).toBe(0);
    });
  });

  describe('getMySkills', () => {
    it("splits the caller's listings into teaching and learning, sorted by name", async () => {
      prisma.userSkill.findMany.mockResolvedValue([
        listing('TEACH', 'Python'),
        listing('LEARN', 'Spanish'),
        listing('TEACH', 'Excel'),
      ]);

      const result = await service.getMySkills(USER_ID);

      expect(prisma.userSkill.findMany.mock.calls[0][0].where).toEqual({
        userId: USER_ID,
      });
      expect(result.teaching.map((l) => l.skill.name)).toEqual([
        'Excel',
        'Python',
      ]);
      expect(result.learning.map((l) => l.skill.name)).toEqual(['Spanish']);
    });
  });

  describe('addMySkill', () => {
    const dto = {
      skillId: SKILL_ID,
      type: 'TEACH' as const,
      level: 'ADVANCED' as const,
      description: 'pandas',
    };

    it('creates a listing with an explicit field list', async () => {
      prisma.skill.findFirst.mockResolvedValue({ id: SKILL_ID });
      prisma.userSkill.count.mockResolvedValue(0);
      prisma.userSkill.create.mockResolvedValue(listing('TEACH', 'Python'));

      await service.addMySkill(USER_ID, {
        ...dto,
        userId: 'someone-else',
      } as typeof dto);

      expect(prisma.skill.findFirst.mock.calls[0][0].where).toEqual({
        id: SKILL_ID,
        isActive: true,
        category: { isActive: true },
      });
      expect(prisma.userSkill.create.mock.calls[0][0].data).toEqual({
        userId: USER_ID,
        skillId: SKILL_ID,
        type: 'TEACH',
        level: 'ADVANCED',
        description: 'pandas',
      });
    });

    it('stores a missing description as null', async () => {
      prisma.skill.findFirst.mockResolvedValue({ id: SKILL_ID });
      prisma.userSkill.count.mockResolvedValue(0);
      prisma.userSkill.create.mockResolvedValue(listing('LEARN', 'Python'));

      await service.addMySkill(USER_ID, {
        skillId: SKILL_ID,
        type: 'LEARN',
        level: 'BEGINNER',
      });

      expect(
        prisma.userSkill.create.mock.calls[0][0].data.description,
      ).toBeNull();
    });

    it('rejects a missing or inactive skill with 404 SKILL_NOT_FOUND', async () => {
      prisma.skill.findFirst.mockResolvedValue(null);

      await expectHttpError(
        service.addMySkill(USER_ID, dto),
        NotFoundException,
        SkillsErrorCode.SKILL_NOT_FOUND,
      );
      expect(prisma.userSkill.create).not.toHaveBeenCalled();
    });

    it('rejects more than the maximum number of listings', async () => {
      prisma.skill.findFirst.mockResolvedValue({ id: SKILL_ID });
      prisma.userSkill.count.mockResolvedValue(MAX_LISTINGS_PER_USER);

      await expectHttpError(
        service.addMySkill(USER_ID, dto),
        ConflictException,
        SkillsErrorCode.LISTING_LIMIT_REACHED,
      );
      expect(prisma.userSkill.create).not.toHaveBeenCalled();
    });

    it('turns a unique-constraint violation into 409 SKILL_ALREADY_LISTED', async () => {
      prisma.skill.findFirst.mockResolvedValue({ id: SKILL_ID });
      prisma.userSkill.count.mockResolvedValue(3);
      prisma.userSkill.create.mockRejectedValue(
        Object.assign(new Error('Unique constraint'), { code: 'P2002' }),
      );

      await expectHttpError(
        service.addMySkill(USER_ID, dto),
        ConflictException,
        SkillsErrorCode.SKILL_ALREADY_LISTED,
      );
    });

    it('re-throws unexpected database errors', async () => {
      prisma.skill.findFirst.mockResolvedValue({ id: SKILL_ID });
      prisma.userSkill.count.mockResolvedValue(0);
      prisma.userSkill.create.mockRejectedValue(new Error('connection lost'));

      await expect(service.addMySkill(USER_ID, dto)).rejects.toThrow(
        'connection lost',
      );
    });
  });

  describe('updateMySkill', () => {
    it("updates only level and description of the caller's own listing", async () => {
      prisma.userSkill.findFirst.mockResolvedValue({ id: LISTING_ID });
      prisma.userSkill.update.mockResolvedValue(listing('TEACH', 'Python'));

      await service.updateMySkill(USER_ID, LISTING_ID, {
        level: 'EXPERT',
        description: null,
      });

      expect(prisma.userSkill.findFirst.mock.calls[0][0].where).toEqual({
        id: LISTING_ID,
        userId: USER_ID,
      });
      expect(prisma.userSkill.update.mock.calls[0][0]).toMatchObject({
        where: { id: LISTING_ID },
        data: { level: 'EXPERT', description: null },
      });
    });

    it('leaves out fields that were not sent', async () => {
      prisma.userSkill.findFirst.mockResolvedValue({ id: LISTING_ID });
      prisma.userSkill.update.mockResolvedValue(listing('TEACH', 'Python'));

      await service.updateMySkill(USER_ID, LISTING_ID, { level: 'BEGINNER' });

      expect(prisma.userSkill.update.mock.calls[0][0].data).toEqual({
        level: 'BEGINNER',
      });
    });

    it("returns 404 LISTING_NOT_FOUND for a missing listing or someone else's", async () => {
      prisma.userSkill.findFirst.mockResolvedValue(null);

      await expectHttpError(
        service.updateMySkill(USER_ID, LISTING_ID, { level: 'EXPERT' }),
        NotFoundException,
        SkillsErrorCode.LISTING_NOT_FOUND,
      );
      expect(prisma.userSkill.update).not.toHaveBeenCalled();
    });
  });

  describe('removeMySkill', () => {
    it("deletes only the caller's listing", async () => {
      prisma.userSkill.deleteMany.mockResolvedValue({ count: 1 });

      await service.removeMySkill(USER_ID, LISTING_ID);

      expect(prisma.userSkill.deleteMany).toHaveBeenCalledWith({
        where: { id: LISTING_ID, userId: USER_ID },
      });
    });

    it('returns 404 LISTING_NOT_FOUND when nothing was deleted', async () => {
      prisma.userSkill.deleteMany.mockResolvedValue({ count: 0 });

      await expectHttpError(
        service.removeMySkill(USER_ID, LISTING_ID),
        NotFoundException,
        SkillsErrorCode.LISTING_NOT_FOUND,
      );
    });
  });
});
