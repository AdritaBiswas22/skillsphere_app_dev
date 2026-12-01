import type { PrismaService } from '../../prisma/prisma.service.js';
import { DiscoveryController } from './discovery.controller.js';
import { DiscoveryService, levelsAtLeast } from './discovery.service.js';
import { MatchQueryDto, StudentSearchQueryDto } from './dto/discovery.dto.js';

const ME = '01900000-0000-7000-8000-000000000001';
const OTHER = '01900000-0000-7000-8000-000000000002';
const SKILL = '01900000-0000-7000-8000-0000000000bb';
const CAT = '01900000-0000-7000-8000-0000000000cc';
const UNI = '01900000-0000-7000-8000-0000000000dd';

const VISIBLE = {
  role: 'STUDENT',
  status: 'ACTIVE',
  emailVerifiedAt: { not: null },
  profile: { is: { isDiscoverable: true } },
};
const OFFERED = { isActive: true, category: { isActive: true } };

function query(values: Partial<StudentSearchQueryDto> = {}) {
  return Object.assign(new StudentSearchQueryDto(), values);
}

function cardRow(id = OTHER, overrides: Record<string, unknown> = {}) {
  return {
    id,
    universityId: 'uni-b',
    university: { name: 'Eastlake', shortName: 'EIT' },
    profile: {
      displayName: 'Leo O.',
      headline: null,
      avatarUrl: null,
      fieldOfStudy: 'AI',
      studyLevel: 'POSTGRADUATE',
      yearOfStudy: 1,
    },
    skills: [
      {
        type: 'TEACH',
        level: 'EXPERT',
        skill: {
          id: 'python',
          name: 'Python',
          category: { id: 'tech', name: 'Tech' },
        },
      },
      {
        type: 'LEARN',
        level: 'BEGINNER',
        skill: {
          id: 'guitar',
          name: 'Guitar',
          category: { id: 'music', name: 'Music' },
        },
      },
    ],
    ...overrides,
  };
}

function createPrismaMock() {
  return {
    user: { count: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    $queryRaw: vi.fn(),
  };
}

describe('DiscoveryService', () => {
  let prisma: ReturnType<typeof createPrismaMock>;
  let service: DiscoveryService;

  beforeEach(() => {
    prisma = createPrismaMock();
    service = new DiscoveryService(prisma as unknown as PrismaService);
  });

  describe('buildStudentWhere', () => {
    it('always applies the visibility rule and excludes the viewer', () => {
      expect(service.buildStudentWhere(ME, query())).toEqual({
        AND: [VISIBLE, { id: { not: ME } }],
      });
    });

    it('searches public text fields and skill names only, with LIKE wildcards escaped', () => {
      const where = service.buildStudentWhere(ME, query({ q: '50%_py' }));
      const contains = { contains: '50\\%\\_py', mode: 'insensitive' };
      expect(where.AND).toContainEqual({
        OR: [
          { profile: { is: { displayName: contains } } },
          { profile: { is: { headline: contains } } },
          { profile: { is: { fieldOfStudy: contains } } },
          { skills: { some: { skill: { ...OFFERED, name: contains } } } },
        ],
      });
      // Legal names and emails are never searchable.
      const text = JSON.stringify(where);
      expect(text).not.toMatch(/fullName|firstName|lastName|"email"/);
    });

    it('puts skill, category, type and level into ONE listing condition', () => {
      const where = service.buildStudentWhere(
        ME,
        query({
          skillId: SKILL,
          categoryId: CAT,
          type: 'TEACH',
          minLevel: 'ADVANCED',
        }),
      );
      expect(where.AND).toContainEqual({
        skills: {
          some: {
            type: 'TEACH',
            skillId: SKILL,
            level: { in: ['ADVANCED', 'EXPERT'] },
            skill: { ...OFFERED, categoryId: CAT },
          },
        },
      });
    });

    it('filters by university', () => {
      const where = service.buildStudentWhere(ME, query({ universityId: UNI }));
      expect(where.AND).toContainEqual({ universityId: UNI });
    });

    it('a level filter alone still requires an offered listing', () => {
      const where = service.buildStudentWhere(
        ME,
        query({ minLevel: 'EXPERT' }),
      );
      expect(where.AND).toContainEqual({
        skills: { some: { level: { in: ['EXPERT'] }, skill: OFFERED } },
      });
    });
  });

  it('levelsAtLeast lists the level and everything above', () => {
    expect(levelsAtLeast('BEGINNER')).toEqual([
      'BEGINNER',
      'INTERMEDIATE',
      'ADVANCED',
      'EXPERT',
    ]);
    expect(levelsAtLeast('INTERMEDIATE')).toEqual([
      'INTERMEDIATE',
      'ADVANCED',
      'EXPERT',
    ]);
  });

  describe('searchStudents', () => {
    it('pages, sorts by name by default and returns only public card fields', async () => {
      prisma.user.count.mockResolvedValue(41);
      prisma.user.findMany.mockResolvedValue([cardRow()]);

      const result = await service.searchStudents(
        ME,
        query({ page: 3, pageSize: 20 }),
      );

      const args = prisma.user.findMany.mock.calls[0][0];
      expect(args).toMatchObject({ skip: 40, take: 20 });
      expect(args.orderBy).toEqual([
        { profile: { displayName: 'asc' } },
        { id: 'asc' },
      ]);
      expect(Object.keys(args.select).sort()).toEqual([
        'id',
        'profile',
        'skills',
        'university',
        'universityId',
      ]);
      expect(Object.keys(args.select.profile.select)).not.toContain('fullName');
      expect(result).toMatchObject({
        page: 3,
        pageSize: 20,
        total: 41,
        totalPages: 3,
      });
      expect(result.items[0]).toEqual({
        userId: OTHER,
        displayName: 'Leo O.',
        headline: null,
        avatarUrl: null,
        fieldOfStudy: 'AI',
        studyLevel: 'POSTGRADUATE',
        yearOfStudy: 1,
        university: { name: 'Eastlake', shortName: 'EIT' },
        teaching: [
          {
            skillId: 'python',
            name: 'Python',
            level: 'EXPERT',
            category: { id: 'tech', name: 'Tech' },
          },
        ],
        learning: [
          {
            skillId: 'guitar',
            name: 'Guitar',
            level: 'BEGINNER',
            category: { id: 'music', name: 'Music' },
          },
        ],
      });
      expect(result.items[0]).not.toHaveProperty('universityId');
    });

    it('sorts newest first on request', async () => {
      prisma.user.count.mockResolvedValue(0);
      prisma.user.findMany.mockResolvedValue([]);
      await service.searchStudents(ME, query({ sort: 'newest' }));
      expect(prisma.user.findMany.mock.calls[0][0].orderBy).toEqual([
        { createdAt: 'desc' },
        { id: 'asc' },
      ]);
    });
  });

  describe('findMatches', () => {
    const viewer = {
      universityId: 'uni-a',
      skills: [
        {
          type: 'LEARN',
          level: 'BEGINNER',
          skill: {
            id: 'python',
            name: 'Python',
            category: { id: 'tech', name: 'Tech' },
          },
        },
      ],
    };
    const matchQuery = (values: Partial<MatchQueryDto> = {}) =>
      Object.assign(new MatchQueryDto(), values);

    it('returns nothing (without querying) when the viewer has no listings', async () => {
      prisma.user.findUnique.mockResolvedValue({
        universityId: null,
        skills: [],
      });

      const result = await service.findMatches(ME, matchQuery());

      expect(result).toMatchObject({
        items: [],
        total: 0,
        basis: { learningSkills: 0, teachingSkills: 0 },
      });
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('keeps the SQL ranking order and explains each match', async () => {
      prisma.user.findUnique.mockResolvedValue(viewer);
      const second = '01900000-0000-7000-8000-000000000003';
      prisma.$queryRaw
        .mockResolvedValueOnce([
          { id: OTHER, score: 13 },
          { id: second, score: 10 },
        ])
        .mockResolvedValueOnce([{ total: 2 }]);
      // findMany returns rows in a different order than the ranking.
      prisma.user.findMany.mockResolvedValue([
        cardRow(second, {
          skills: [
            {
              type: 'TEACH',
              level: 'BEGINNER',
              skill: {
                id: 'python',
                name: 'Python',
                category: { id: 'tech', name: 'Tech' },
              },
            },
          ],
        }),
        cardRow(OTHER),
      ]);

      const result = await service.findMatches(ME, matchQuery({ pageSize: 2 }));

      expect(result.items.map((m) => m.student.userId)).toEqual([
        OTHER,
        second,
      ]);
      expect(result.items[0]).toMatchObject({
        score: 13,
        mutual: false,
        reasons: [
          {
            kind: 'CAN_TEACH_YOU',
            skill: { name: 'Python' },
            theirLevel: 'EXPERT',
            yourLevel: 'BEGINNER',
          },
        ],
      });
      expect(result).toMatchObject({
        total: 2,
        totalPages: 1,
        basis: { learningSkills: 1, teachingSkills: 0 },
      });
      // The page is re-checked against the visibility rule.
      expect(prisma.user.findMany.mock.calls[0][0].where.AND[0]).toEqual(
        VISIBLE,
      );
    });

    it('drops a ranked student who became invisible in the meantime', async () => {
      prisma.user.findUnique.mockResolvedValue(viewer);
      prisma.$queryRaw
        .mockResolvedValueOnce([{ id: OTHER, score: 13 }])
        .mockResolvedValueOnce([{ total: 1 }]);
      prisma.user.findMany.mockResolvedValue([]);

      const result = await service.findMatches(ME, matchQuery());

      expect(result.items).toEqual([]);
    });
  });
});

describe('DiscoveryController', () => {
  it('passes the signed-in user id (never a client-supplied one) to the service', async () => {
    const service = {
      searchStudents: vi.fn().mockResolvedValue('students'),
      findMatches: vi.fn().mockResolvedValue('matches'),
    };
    const controller = new DiscoveryController(
      service as unknown as DiscoveryService,
    );
    const user = { id: ME, role: 'STUDENT' as const, sessionId: 's' };

    expect(await controller.students(user, query({ q: 'x' }))).toBe('students');
    expect(service.searchStudents).toHaveBeenCalledWith(
      ME,
      expect.objectContaining({ q: 'x' }),
    );
    const mq = Object.assign(new MatchQueryDto(), {
      direction: 'CAN_TEACH_ME' as const,
    });
    expect(await controller.matches(user, mq)).toBe('matches');
    expect(service.findMatches).toHaveBeenCalledWith(ME, mq);
  });
});
