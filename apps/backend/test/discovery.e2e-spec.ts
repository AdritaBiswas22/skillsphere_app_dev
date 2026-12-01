import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import type {
  ProficiencyLevel,
  UserRole,
  UserSkillType,
  UserStatus,
} from '../src/generated/prisma/client.js';
import { explainMatch } from '../src/modules/discovery/matching.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Discovery and matching end-to-end tests: the real app, real HTTP requests
 * and the real local database.
 *
 * Isolation: every run creates its own fictional universities, category,
 * skills and students (names contain a random run id). Matching only links
 * students through shared skills/categories, and this run's skills are used
 * by nobody else, so existing development data cannot change the expected
 * ranking. Only this run's rows are deleted afterwards; row counts are
 * checked at the end.
 */

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const UNKNOWN_ID = '01900000-0000-7000-8000-000000000000';

type Json = Record<string, unknown>;
interface Card extends Json {
  userId: string;
  displayName: string;
  teaching: { skillId: string; name: string; level: string }[];
  learning: { skillId: string; name: string; level: string }[];
}
interface Match extends Json {
  student: Card;
  score: number;
  mutual: boolean;
  reasons: Json[];
}

const name = (label: string) => `E2E${run} ${label}`;

describe('Discovery API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let countsBefore: Record<string, number>;
  let passwordHash: string;

  const uni: Record<'A' | 'B' | 'old', string> = { A: '', B: '', old: '' };
  const cat: Record<'X' | 'Y', string> = { X: '', Y: '' };
  const skill: Record<string, string> = {};
  const users: Record<string, { id: string; token?: string }> = {};

  const api = () => request(app.getHttpServer());
  const get = (who: string, url: string, query: Json = {}) =>
    api()
      .get(url)
      .query(query)
      .set('Authorization', `Bearer ${users[who].token}`);

  const countAll = async () => ({
    universities: await prisma.university.count(),
    users: await prisma.user.count(),
    profiles: await prisma.profile.count(),
    skillCategories: await prisma.skillCategory.count(),
    skills: await prisma.skill.count(),
    userSkills: await prisma.userSkill.count(),
  });

  async function student(
    key: string,
    options: {
      university: 'A' | 'B';
      listings?: [string, UserSkillType, ProficiencyLevel][];
      status?: UserStatus;
      verified?: boolean;
      discoverable?: boolean;
      role?: UserRole;
      headline?: string;
    },
  ) {
    const user = await prisma.user.create({
      data: {
        email: `${key.toLowerCase().replace(/\W/g, '')}.${run}@e2e-disc-${run}.example`,
        passwordHash,
        role: options.role ?? 'STUDENT',
        status: options.status ?? 'ACTIVE',
        emailVerifiedAt: options.verified === false ? null : new Date(),
        universityId: uni[options.university],
        profile: {
          create: {
            fullName: `Secret Legal ${run} ${key}`,
            displayName: name(key),
            headline: options.headline ?? null,
            isDiscoverable: options.discoverable ?? true,
          },
        },
        skills: {
          create: (options.listings ?? []).map(([label, type, level]) => ({
            skillId: skill[label],
            type,
            level,
          })),
        },
      },
    });
    users[key] = { id: user.id };
  }

  async function login(key: string) {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: users[key].id },
    });
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    users[key].token = (res.body as { accessToken: string }).accessToken;
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      MAIL_TRANSPORT: 'memory',
      THROTTLE_LIMIT: '100000',
      AUTH_THROTTLE_LIMIT: '100000',
      ACCOUNT_THROTTLE_LIMIT: '100000',
    });
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    countsBefore = await countAll();
    passwordHash = await hashPassword(PASSWORD);

    for (const [key, label, isActive] of [
      ['A', 'Alpha', true],
      ['B', 'Bravo', true],
      ['old', 'Retired', false],
    ] as const) {
      const created = await prisma.university.create({
        data: {
          name: `E2E Discovery ${label} University ${run}`,
          shortName: `D${label[0]}${run.slice(0, 3)}`,
          slug: `e2e-discovery-${label.toLowerCase()}-${run}`,
          country: 'GB',
          isActive,
        },
      });
      uni[key] = created.id;
    }
    for (const key of ['X', 'Y'] as const) {
      const created = await prisma.skillCategory.create({
        data: {
          name: `E2E Disc Category ${key} ${run}`,
          slug: `e2e-disc-cat-${key.toLowerCase()}-${run}`,
        },
      });
      cat[key] = created.id;
    }
    const skills: [string, 'X' | 'Y', boolean][] = [
      ['Alpha', 'X', true],
      ['Beta', 'X', true],
      ['Delta', 'X', true],
      ['Retired', 'X', false],
      ['Gamma', 'Y', true],
      ['Epsilon', 'Y', true],
    ];
    for (const [label, category, isActive] of skills) {
      const created = await prisma.skill.create({
        data: {
          name: name(label),
          slug: `e2e-disc-${label.toLowerCase()}-${run}`,
          categoryId: cat[category],
          isActive,
        },
      });
      skill[label] = created.id;
    }

    // The viewer: wants Alpha (Beginner) and Beta (Intermediate), teaches Gamma (Expert).
    await student('Viewer', {
      university: 'A',
      listings: [
        ['Alpha', 'LEARN', 'BEGINNER'],
        ['Beta', 'LEARN', 'INTERMEDIATE'],
        ['Gamma', 'TEACH', 'EXPERT'],
      ],
    });
    // Expected scores (see matching.ts):
    // Mutual: teaches Beta ADV (10+1), learns Gamma BEG (6+3), exchange 3      = 23
    await student('Mutual', {
      university: 'B',
      headline: 'Physics tutor',
      listings: [
        ['Beta', 'TEACH', 'ADVANCED'],
        ['Gamma', 'LEARN', 'BEGINNER'],
      ],
    });
    // Teacher One: teaches Alpha EXPERT (10+3)                                 = 13
    await student('Teacher One', {
      university: 'B',
      listings: [['Alpha', 'TEACH', 'EXPERT']],
    });
    // Teacher Two: teaches Alpha BEG (10+0), Delta related (+2), same uni (+1) = 13 (tie -> name)
    await student('Teacher Two', {
      university: 'A',
      listings: [
        ['Alpha', 'TEACH', 'BEGINNER'],
        ['Delta', 'TEACH', 'EXPERT'],
      ],
    });
    // Learner: learns Gamma INT (6+2); also teaches Gamma (no effect)          = 8
    await student('Learner', {
      university: 'B',
      listings: [
        ['Gamma', 'LEARN', 'INTERMEDIATE'],
        ['Gamma', 'TEACH', 'ADVANCED'],
      ],
    });
    // Related only (Delta is in category X, where the viewer wants to learn)   = 2 each
    await student('Rel B', {
      university: 'B',
      listings: [['Delta', 'TEACH', 'ADVANCED']],
    });
    await student('Rel A', {
      university: 'B',
      listings: [['Delta', 'TEACH', 'BEGINNER']],
    });
    // Not matches:
    await student('Unrelated', {
      university: 'A',
      listings: [['Epsilon', 'TEACH', 'EXPERT']],
    });
    await student('Retired Only', {
      university: 'B',
      listings: [['Retired', 'TEACH', 'EXPERT']],
    });
    // Never visible, even though they teach exactly what the viewer wants:
    await student('Hidden', {
      university: 'B',
      discoverable: false,
      listings: [
        ['Alpha', 'TEACH', 'EXPERT'],
        ['Gamma', 'LEARN', 'BEGINNER'],
      ],
    });
    await student('Suspended', {
      university: 'B',
      status: 'SUSPENDED',
      listings: [['Alpha', 'TEACH', 'EXPERT']],
    });
    await student('Pending', {
      university: 'B',
      status: 'PENDING_VERIFICATION',
      verified: false,
      listings: [['Alpha', 'TEACH', 'EXPERT']],
    });
    await student('Admin', {
      university: 'B',
      role: 'ADMIN',
      listings: [['Alpha', 'TEACH', 'EXPERT']],
    });
    // A viewer with no listings at all.
    await student('Newcomer', { university: 'A' });

    await login('Viewer');
    await login('Newcomer');
    await login('Hidden');
  });

  afterAll(async () => {
    if (prisma) {
      const uniIds = Object.values(uni).filter(Boolean);
      const catIds = Object.values(cat).filter(Boolean);
      if (uniIds.length) {
        await prisma.user.deleteMany({
          where: { universityId: { in: uniIds } },
        });
        await prisma.university.deleteMany({ where: { id: { in: uniIds } } });
      }
      if (catIds.length) {
        await prisma.skill.deleteMany({
          where: { categoryId: { in: catIds } },
        });
        await prisma.skillCategory.deleteMany({
          where: { id: { in: catIds } },
        });
      }
    }
    await app?.close();
  });

  const INVISIBLE = ['Hidden', 'Suspended', 'Pending', 'Admin'];
  const names = (cards: Card[]) => cards.map((c) => c.displayName);
  const PRIVATE_KEYS =
    /"(email|fullName|firstName|lastName|passwordHash|status|role|isDiscoverable|emailVerifiedAt|universityId|refreshToken|tokenHash)"/;

  // ─────────────────────────────── Auth ───────────────────────────────

  it.each([
    '/api/v1/discovery/students',
    '/api/v1/discovery/matches',
    '/api/v1/universities',
  ])('%s requires a valid access token', async (url) => {
    const res = await api().get(url).expect(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');
    await api().get(url).set('Authorization', 'Bearer nope').expect(401);
  });

  // ─────────────────────────────── Browse & search ───────────────────────────────

  describe('GET /discovery/students', () => {
    const students = (query: Json, who = 'Viewer') =>
      get(who, '/api/v1/discovery/students', query);

    it('lists eligible students of a university, sorted by name, without ineligible accounts', async () => {
      const res = await students({ universityId: uni.B }).expect(200);
      expect(names(res.body.items as Card[])).toEqual(
        [
          'Learner',
          'Mutual',
          'Rel A',
          'Rel B',
          'Retired Only',
          'Teacher One',
        ].map(name),
      );
      expect(res.body).toMatchObject({
        page: 1,
        pageSize: 20,
        total: 6,
        totalPages: 1,
      });
    });

    it('never includes the viewer', async () => {
      const res = await students({ universityId: uni.A }).expect(200);
      const list = names(res.body.items as Card[]);
      expect(list).toEqual(['Newcomer', 'Teacher Two', 'Unrelated'].map(name));
      expect(list).not.toContain(name('Viewer'));
    });

    it('returns only public card fields', async () => {
      const res = await students({ q: run }).expect(200);
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(PRIVATE_KEYS);
      expect(text).not.toContain('Secret Legal');
      expect(text).not.toContain('@e2e-disc');
      const mutual = (res.body.items as Card[]).find(
        (c) => c.displayName === name('Mutual'),
      )!;
      expect(mutual).toEqual({
        userId: users.Mutual.id,
        displayName: name('Mutual'),
        headline: 'Physics tutor',
        avatarUrl: null,
        fieldOfStudy: null,
        studyLevel: null,
        yearOfStudy: null,
        university: {
          name: `E2E Discovery Bravo University ${run}`,
          shortName: `DB${run.slice(0, 3)}`,
        },
        teaching: [
          {
            skillId: skill.Beta,
            name: name('Beta'),
            level: 'ADVANCED',
            category: { id: cat.X, name: `E2E Disc Category X ${run}` },
          },
        ],
        learning: [
          {
            skillId: skill.Gamma,
            name: name('Gamma'),
            level: 'BEGINNER',
            category: { id: cat.Y, name: `E2E Disc Category Y ${run}` },
          },
        ],
      });
    });

    it('searches display names, headlines and skill names case-insensitively', async () => {
      const byName = await students({ q: `e2e${run} TEACHER` }).expect(200);
      expect(names(byName.body.items as Card[])).toEqual(
        ['Teacher One', 'Teacher Two'].map(name),
      );

      const byHeadline = await students({ q: 'physics tutor' }).expect(200);
      expect(names(byHeadline.body.items as Card[])).toContain(name('Mutual'));

      const bySkill = await students({ q: name('Alpha') }).expect(200);
      expect(names(bySkill.body.items as Card[])).toEqual(
        ['Teacher One', 'Teacher Two'].map(name),
      );
    });

    it('never matches legal names or emails (no private data through search)', async () => {
      expect(
        (await students({ q: `Secret Legal ${run}` }).expect(200)).body.total,
      ).toBe(0);
      expect(
        (await students({ q: `@e2e-disc-${run}` }).expect(200)).body.total,
      ).toBe(0);
    });

    it('does not find hidden or ineligible students, however precisely you search', async () => {
      for (const key of INVISIBLE) {
        const res = await students({ q: name(key) }).expect(200);
        expect(res.body.total, key).toBe(0);
      }
      const bySkill = await students({ skillId: skill.Alpha }).expect(200);
      for (const key of INVISIBLE)
        expect(names(bySkill.body.items as Card[])).not.toContain(name(key));
    });

    it('filters by skill and type', async () => {
      const teach = await students({
        skillId: skill.Gamma,
        type: 'TEACH',
      }).expect(200);
      expect(names(teach.body.items as Card[])).toEqual([name('Learner')]); // viewer excluded
      const learn = await students({
        skillId: skill.Gamma,
        type: 'LEARN',
      }).expect(200);
      expect(names(learn.body.items as Card[])).toEqual(
        ['Learner', 'Mutual'].map(name),
      );
    });

    it('lists a student once even if they both teach and learn the skill', async () => {
      const res = await students({ skillId: skill.Gamma }).expect(200);
      expect(names(res.body.items as Card[])).toEqual(
        ['Learner', 'Mutual'].map(name),
      );
    });

    it('applies skill, type and minimum level to the SAME listing', async () => {
      const res = await students({
        skillId: skill.Alpha,
        type: 'TEACH',
        minLevel: 'ADVANCED',
      }).expect(200);
      // Teacher Two teaches Alpha at BEGINNER (and Delta at EXPERT): must not match.
      expect(names(res.body.items as Card[])).toEqual([name('Teacher One')]);
    });

    it('filters by category, and ignores inactive skills', async () => {
      const res = await students({
        categoryId: cat.X,
        type: 'TEACH',
        universityId: uni.B,
      }).expect(200);
      expect(names(res.body.items as Card[])).toEqual(
        ['Mutual', 'Rel A', 'Rel B', 'Teacher One'].map(name),
      );
      expect(names(res.body.items as Card[])).not.toContain(
        name('Retired Only'),
      );
    });

    it('combines text, university, category and level filters', async () => {
      const res = await students({
        q: 'rel',
        universityId: uni.B,
        categoryId: cat.X,
        minLevel: 'ADVANCED',
      }).expect(200);
      expect(names(res.body.items as Card[])).toEqual([name('Rel B')]);
    });

    it('paginates and sorts by newest', async () => {
      const page1 = await students({ universityId: uni.B, pageSize: 4 }).expect(
        200,
      );
      const page2 = await students({
        universityId: uni.B,
        pageSize: 4,
        page: 2,
      }).expect(200);
      expect(page1.body).toMatchObject({ total: 6, totalPages: 2 });
      expect(page1.body.items).toHaveLength(4);
      expect(names(page2.body.items as Card[])).toEqual(
        ['Retired Only', 'Teacher One'].map(name),
      );
      const page9 = await students({
        universityId: uni.B,
        pageSize: 4,
        page: 9,
      }).expect(200);
      expect(page9.body.items).toEqual([]);

      const newest = await students({
        universityId: uni.B,
        sort: 'newest',
      }).expect(200);
      expect(names(newest.body.items as Card[])[0]).toBe(name('Retired Only'));
    });

    it('treats LIKE wildcards literally', async () => {
      expect(
        (await students({ q: '%', universityId: uni.B }).expect(200)).body
          .total,
      ).toBe(0);
      expect(
        (await students({ q: '_', universityId: uni.B }).expect(200)).body
          .total,
      ).toBe(0);
    });

    it.each([
      [{ skillId: "1' OR '1'='1" }],
      [{ universityId: 'abc' }],
      [{ type: 'MENTOR' }],
      [{ minLevel: 'GURU' }],
      [{ sort: 'password' }],
      [{ pageSize: 51 }],
      [{ page: 0 }],
      [{ email: 'x' }],
    ])('rejects invalid query %j', async (query) => {
      await students(query).expect(400);
    });

    it('an unknown university or skill simply finds nobody', async () => {
      expect(
        (await students({ universityId: UNKNOWN_ID }).expect(200)).body.total,
      ).toBe(0);
      expect(
        (await students({ skillId: UNKNOWN_ID }).expect(200)).body.total,
      ).toBe(0);
    });
  });

  // ─────────────────────────────── Matching ───────────────────────────────

  describe('GET /discovery/matches', () => {
    const matches = (query: Json = {}, who = 'Viewer') =>
      get(who, '/api/v1/discovery/matches', query);

    it('ranks by the documented points, with ties broken by name', async () => {
      const res = await matches().expect(200);
      const items = res.body.items as Match[];
      expect(items.map((m) => [m.student.displayName, m.score])).toEqual([
        [name('Mutual'), 23],
        [name('Teacher One'), 13],
        [name('Teacher Two'), 13],
        [name('Learner'), 8],
        [name('Rel A'), 2],
        [name('Rel B'), 2],
      ]);
      expect(res.body).toMatchObject({
        total: 6,
        totalPages: 1,
        basis: { learningSkills: 2, teachingSkills: 1 },
      });
    });

    it('SQL ranking and the explained reasons always agree', async () => {
      const res = await matches().expect(200);
      const viewer = {
        universityId: uni.A,
        listings: [
          {
            skillId: skill.Alpha,
            name: name('Alpha'),
            type: 'LEARN' as const,
            level: 'BEGINNER' as const,
            category: { id: cat.X, name: '' },
          },
          {
            skillId: skill.Beta,
            name: name('Beta'),
            type: 'LEARN' as const,
            level: 'INTERMEDIATE' as const,
            category: { id: cat.X, name: '' },
          },
          {
            skillId: skill.Gamma,
            name: name('Gamma'),
            type: 'TEACH' as const,
            level: 'EXPERT' as const,
            category: { id: cat.Y, name: '' },
          },
        ],
      };
      for (const m of res.body.items as Match[]) {
        const university = m.student.university as { name: string };
        const sameUni =
          university.name === `E2E Discovery Alpha University ${run}`;
        const explained = explainMatch(viewer, {
          universityId: sameUni ? uni.A : uni.B,
          universityName: university.name,
          teaching: m.student.teaching as never,
          learning: m.student.learning as never,
        });
        expect(explained.score, m.student.displayName).toBe(m.score);
      }
    });

    it('explains each match', async () => {
      const items = (await matches().expect(200)).body.items as Match[];
      const mutual = items[0];
      expect(mutual.mutual).toBe(true);
      expect(mutual.reasons).toEqual([
        {
          kind: 'CAN_TEACH_YOU',
          skill: { id: skill.Beta, name: name('Beta') },
          theirLevel: 'ADVANCED',
          yourLevel: 'INTERMEDIATE',
        },
        {
          kind: 'WANTS_TO_LEARN_FROM_YOU',
          skill: { id: skill.Gamma, name: name('Gamma') },
          theirLevel: 'BEGINNER',
          yourLevel: 'EXPERT',
        },
      ]);
      const two = items.find(
        (m) => m.student.displayName === name('Teacher Two'),
      )!;
      expect(two.mutual).toBe(false);
      expect(two.reasons.map((r) => r.kind)).toEqual([
        'CAN_TEACH_YOU',
        'RELATED_CATEGORY',
        'SAME_UNIVERSITY',
      ]);
      expect(two.reasons[1]).toEqual({
        kind: 'RELATED_CATEGORY',
        category: { id: cat.X, name: `E2E Disc Category X ${run}` },
        skills: [name('Delta')],
      });
    });

    it('never suggests ineligible, unrelated or same-university-only students, or the viewer', async () => {
      const list = ((await matches().expect(200)).body.items as Match[]).map(
        (m) => m.student.displayName,
      );
      for (const key of [
        ...INVISIBLE,
        'Unrelated',
        'Retired Only',
        'Newcomer',
        'Viewer',
      ]) {
        expect(list).not.toContain(name(key));
      }
    });

    it('filters by direction', async () => {
      const teachMe = (await matches({ direction: 'CAN_TEACH_ME' }).expect(200))
        .body.items as Match[];
      expect(teachMe.map((m) => m.student.displayName)).toEqual(
        ['Mutual', 'Teacher One', 'Teacher Two', 'Rel A', 'Rel B'].map(name),
      );
      const learnFromMe = (
        await matches({ direction: 'WANT_TO_LEARN_FROM_ME' }).expect(200)
      ).body.items as Match[];
      expect(learnFromMe.map((m) => m.student.displayName)).toEqual(
        ['Mutual', 'Learner'].map(name),
      );
    });

    it('paginates in the database', async () => {
      const page2 = await matches({ pageSize: 2, page: 2 }).expect(200);
      expect(
        (page2.body.items as Match[]).map((m) => m.student.displayName),
      ).toEqual(['Teacher Two', 'Learner'].map(name));
      expect(page2.body).toMatchObject({
        page: 2,
        pageSize: 2,
        total: 6,
        totalPages: 3,
      });
      const beyond = await matches({ pageSize: 2, page: 9 }).expect(200);
      expect(beyond.body).toMatchObject({ items: [], total: 6 });
    });

    it('returns no matches (and says why) for a student without listings', async () => {
      const res = await matches({}, 'Newcomer').expect(200);
      expect(res.body).toMatchObject({
        items: [],
        total: 0,
        basis: { learningSkills: 0, teachingSkills: 0 },
      });
    });

    it('a hidden student may still see matches, but is never shown to others', async () => {
      const res = await matches({}, 'Hidden').expect(200);
      // Hidden wants to learn Gamma, which the viewer teaches at EXPERT.
      expect(
        (res.body.items as Match[]).map((m) => m.student.displayName),
      ).toContain(name('Viewer'));
      const viewerSees = (await matches().expect(200)).body.items as Match[];
      expect(viewerSees.map((m) => m.student.displayName)).not.toContain(
        name('Hidden'),
      );
    });

    it('responses contain only public fields', async () => {
      const text = JSON.stringify((await matches().expect(200)).body);
      expect(text).not.toMatch(PRIVATE_KEYS);
      expect(text).not.toContain('Secret Legal');
      expect(text).not.toContain('@e2e-disc');
    });

    it('rejects invalid parameters', async () => {
      await matches({ direction: 'EVERYONE' }).expect(400);
      await matches({ pageSize: 0 }).expect(400);
      await matches({ userId: users.Mutual.id }).expect(400);
    });
  });

  // ─────────────────────────────── Universities & profiles ───────────────────────────────

  it('GET /universities lists active universities with public fields only', async () => {
    const res = await get('Viewer', '/api/v1/universities').expect(200);
    const list = res.body as Json[];
    const ours = list.filter((u) => String(u.name).includes(run));
    expect(ours.map((u) => u.name)).toEqual([
      `E2E Discovery Alpha University ${run}`,
      `E2E Discovery Bravo University ${run}`,
    ]);
    expect(Object.keys(ours[0]).sort()).toEqual([
      'country',
      'id',
      'name',
      'shortName',
    ]);
    expect(list.some((u) => u.id === uni.old)).toBe(false);
  });

  it('public profiles follow the same rule: admins and hidden students give the same 404', async () => {
    for (const key of ['Admin', 'Hidden', 'Suspended', 'Pending']) {
      const res = await get(
        'Viewer',
        `/api/v1/profiles/${users[key].id}`,
      ).expect(404);
      expect(res.body.code, key).toBe('PROFILE_NOT_FOUND');
    }
    await get('Viewer', `/api/v1/profiles/${users.Mutual.id}`).expect(200);
  });

  it('leaves the database as it was (after cleanup)', async () => {
    const uniIds = Object.values(uni);
    const catIds = Object.values(cat);
    await prisma.user.deleteMany({ where: { universityId: { in: uniIds } } });
    await prisma.university.deleteMany({ where: { id: { in: uniIds } } });
    await prisma.skill.deleteMany({ where: { categoryId: { in: catIds } } });
    await prisma.skillCategory.deleteMany({ where: { id: { in: catIds } } });
    uni.A = uni.B = uni.old = '';
    cat.X = cat.Y = '';
    expect(await countAll()).toEqual(countsBefore);
  });
});
