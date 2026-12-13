import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import { avatarsDirectory } from '../src/modules/profiles/avatar-storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Profiles and skills end-to-end tests: the real app, real HTTP requests and
 * the real local database.
 *
 * Isolation: every run creates its own fictional university, students, skill
 * category and skills (all named with a random run id). Only those rows are
 * deleted afterwards, and the last test checks that row counts are back to
 * what they were. Existing seed and development data is never modified.
 */

const run = randomUUID().slice(0, 8);
const DOMAIN = `e2e-ps-${run}.example`;
const PASSWORD = 'blue-river-lantern-42';
const UNKNOWN_ID = '01900000-0000-7000-8000-000000000000';

type Json = Record<string, unknown>;
interface Listing extends Json {
  id: string;
  type: 'TEACH' | 'LEARN';
  level: string;
  description: string | null;
  skill: { id: string; name: string; category: Json };
}

describe('Profiles & Skills API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let countsBefore: Record<string, number>;

  let universityId: string;
  const categoryIds: string[] = [];
  let categoryId: string; // active test category
  let hiddenCategoryId: string; // inactive test category
  const skills: Record<string, string> = {}; // name -> id

  const users: Record<string, { id: string; email: string; token?: string }> =
    {};

  const api = () => request(app.getHttpServer());
  const as = (who: string) => {
    const token = users[who].token;
    if (!token) throw new Error(`${who} is not logged in`);
    return {
      get: (url: string) =>
        api().get(url).set('Authorization', `Bearer ${token}`),
      post: (url: string) =>
        api().post(url).set('Authorization', `Bearer ${token}`),
      patch: (url: string) =>
        api().patch(url).set('Authorization', `Bearer ${token}`),
      put: (url: string) =>
        api().put(url).set('Authorization', `Bearer ${token}`),
      delete: (url: string) =>
        api().delete(url).set('Authorization', `Bearer ${token}`),
    };
  };

  const countAll = async () => ({
    universities: await prisma.university.count(),
    users: await prisma.user.count(),
    profiles: await prisma.profile.count(),
    skillCategories: await prisma.skillCategory.count(),
    skills: await prisma.skill.count(),
    userSkills: await prisma.userSkill.count(),
  });

  async function createStudent(
    key: string,
    options: {
      status?: 'ACTIVE' | 'PENDING_VERIFICATION' | 'SUSPENDED';
      discoverable?: boolean;
    } = {},
  ) {
    const email = `${key}@${DOMAIN}`;
    const status = options.status ?? 'ACTIVE';
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hashPassword(PASSWORD),
        status,
        emailVerifiedAt: status === 'PENDING_VERIFICATION' ? null : new Date(),
        universityId,
        profile: {
          create: {
            fullName: `Legal ${key} Name`,
            displayName: `${key} display`,
            isDiscoverable: options.discoverable ?? true,
          },
        },
      },
    });
    users[key] = { id: user.id, email };
  }

  async function login(key: string) {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email: users[key].email, password: PASSWORD })
      .expect(200);
    users[key].token = (res.body as { accessToken: string }).accessToken;
  }

  const addListing = (who: string, body: Json) =>
    as(who).post('/api/v1/skills/me').send(body);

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

    const university = await prisma.university.create({
      data: {
        name: `E2E Profiles University ${run}`,
        shortName: 'E2EPU',
        slug: `e2e-profiles-university-${run}`,
        country: 'GB',
        domains: { create: [{ domain: DOMAIN }] },
      },
    });
    universityId = university.id;

    const category = await prisma.skillCategory.create({
      data: {
        name: `E2E Category ${run}`,
        slug: `e2e-category-${run}`,
        icon: 'code',
        sortOrder: 9999,
      },
    });
    const hiddenCategory = await prisma.skillCategory.create({
      data: {
        name: `E2E Hidden Category ${run}`,
        slug: `e2e-hidden-category-${run}`,
        isActive: false,
      },
    });
    categoryId = category.id;
    hiddenCategoryId = hiddenCategory.id;
    categoryIds.push(category.id, hiddenCategory.id);

    const make = async (label: string, catId: string, isActive = true) => {
      const name = `E2E ${run} ${label}`;
      const created = await prisma.skill.create({
        data: {
          name,
          slug: `e2e-${run}-${label.toLowerCase()}`,
          categoryId: catId,
          isActive,
        },
      });
      skills[label] = created.id;
    };
    for (const label of ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'])
      await make(label, category.id);
    await make('Retired', category.id, false); // inactive skill
    await make('Orphan', hiddenCategory.id); // active skill in an inactive category

    await createStudent('alice');
    await createStudent('bob');
    await createStudent('hidden', { discoverable: false });
    await createStudent('pending', { status: 'PENDING_VERIFICATION' });
    await createStudent('suspended', { status: 'SUSPENDED' });
    await login('alice');
    await login('bob');
    await login('hidden');
  });

  afterAll(async () => {
    if (prisma) {
      // Only this run's rows. Deleting the users cascades to their profiles and listings.
      if (universityId) {
        await prisma.user.deleteMany({ where: { universityId } });
        await prisma.university.delete({ where: { id: universityId } });
      }
      if (categoryIds.length > 0) {
        await prisma.skill.deleteMany({
          where: { categoryId: { in: categoryIds } },
        });
        await prisma.skillCategory.deleteMany({
          where: { id: { in: categoryIds } },
        });
      }
    }
    await app?.close();
  });

  // ────────────────────────────── Profile picture ───────────────────────────────

  describe('profile picture', () => {
    const URL_PATH = '/api/v1/profiles/me/avatar';
    const picture = (format: 'jpeg' | 'png' | 'webp' | 'gif') =>
      sharp({
        create: { width: 80, height: 60, channels: 3, background: 'teal' },
      })
        .toFormat(format)
        .toBuffer();
    const upload = (who: string, data: Buffer, type = 'image/png') =>
      as(who).put(URL_PATH).set('Content-Type', type).send(data);
    const avatarOf = async (who: string) =>
      (await prisma.profile.findUnique({ where: { userId: users[who].id } }))
        ?.avatarUrl;
    const files = () => {
      const directory = avatarsDirectory(process.env.DATABASE_URL ?? '');
      return existsSync(directory) ? readdirSync(directory).length : 0;
    };

    it('is uploaded, shown everywhere, replaced and removed', async () => {
      const filesBefore = files();
      const first = await upload('alice', await picture('png')).expect(200);
      const { avatarUrl } = first.body as { avatarUrl: string };
      expect(avatarUrl).toMatch(/^\/media\/avatars\/[0-9a-f-]{36}\.jpg$/);

      // The file itself, like the app loads it.
      const file = await api().get(avatarUrl).expect(200);
      expect(file.headers['content-type']).toBe('image/jpeg');
      // The home screen, after a new login, and what another student sees.
      await login('alice');
      const me = await as('alice').get('/api/v1/auth/me').expect(200);
      expect(JSON.stringify(me.body)).toContain(avatarUrl);
      const seen = await as('bob').get(`/api/v1/profiles/${users.alice.id}`);
      expect((seen.body as Json).avatarUrl).toBe(avatarUrl);
      expect(await avatarOf('bob')).toBeNull();

      const second = await upload(
        'alice',
        await picture('webp'),
        'image/webp',
      ).expect(200);
      const replaced = (second.body as { avatarUrl: string }).avatarUrl;
      expect(replaced).not.toBe(avatarUrl);
      await api().get(avatarUrl).expect(404);
      await api().get(replaced).expect(200);
      expect(files()).toBe(filesBefore + 1);

      const removed = await as('alice').delete(URL_PATH).expect(200);
      expect((removed.body as Json).avatarUrl).toBeNull();
      await api().get(replaced).expect(404);
      expect(files()).toBe(filesBefore);
    });

    it('stays as it was after invalid and oversized files', async () => {
      await upload('bob', await picture('jpeg'), 'image/jpeg').expect(200);
      const before = await avatarOf('bob');
      const big = Buffer.concat([await picture('png')], 6 * 1024 * 1024);

      for (const [data, type, status, code] of [
        [
          Buffer.from('<?php // not a picture'),
          'image/png',
          400,
          'INVALID_IMAGE',
        ],
        [await picture('gif'), 'image/jpeg', 400, 'INVALID_IMAGE'],
        [Buffer.from('{}'), 'application/json', 400, 'INVALID_IMAGE'],
        [big, 'image/png', 413, 'IMAGE_TOO_LARGE'],
      ] as const) {
        const res = await upload('bob', data, type).expect(status);
        expect((res.body as Json).code).toBe(code);
      }

      expect(await avatarOf('bob')).toBe(before);
      await api().get(String(before)).expect(200);
      await as('bob').delete(URL_PATH).expect(200);
    });
  });

  // ─────────────────────────────── Authentication ───────────────────────────────

  describe('authentication', () => {
    it.each([
      ['get', '/api/v1/profiles/me'],
      ['patch', '/api/v1/profiles/me'],
      ['put', '/api/v1/profiles/me/avatar'],
      ['delete', '/api/v1/profiles/me/avatar'],
      ['get', `/api/v1/profiles/${UNKNOWN_ID}`],
      ['get', '/api/v1/skills/categories'],
      ['get', '/api/v1/skills'],
      ['get', '/api/v1/skills/me'],
      ['post', '/api/v1/skills/me'],
      ['patch', `/api/v1/skills/me/${UNKNOWN_ID}`],
      ['delete', `/api/v1/skills/me/${UNKNOWN_ID}`],
    ] as const)('%s %s requires a valid access token', async (method, url) => {
      const res = await api()[method](url).expect(401);
      expect(res.body.code).toBe('AUTH_REQUIRED');

      await api()
        [method](url)
        .set('Authorization', 'Bearer not-a-real-token')
        .expect(401);
    });
  });

  // ─────────────────────────────── My profile ───────────────────────────────

  describe('GET /profiles/me', () => {
    it("returns the caller's full profile without secrets", async () => {
      const res = await as('alice').get('/api/v1/profiles/me').expect(200);
      const body = res.body as Json;

      expect(body).toMatchObject({
        userId: users.alice.id,
        email: users.alice.email,
        fullName: 'Legal alice Name',
        displayName: 'alice display',
        timezone: 'UTC',
        languages: [],
        isDiscoverable: true,
        university: {
          id: universityId,
          name: `E2E Profiles University ${run}`,
          shortName: 'E2EPU',
        },
        teaching: [],
        learning: [],
      });
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/passwordHash|argon2|refreshToken|tokenHash/i);
    });
  });

  describe('PATCH /profiles/me', () => {
    it('updates allowed fields, normalises input and persists it', async () => {
      const res = await as('alice')
        .patch('/api/v1/profiles/me')
        .send({
          fullName: '  Alice   Wonder ',
          displayName: 'Alice W.',
          firstName: 'Alice',
          lastName: 'Wonder',
          headline: '  Teaches   maths ',
          bio: 'Line one\r\n\r\n\r\nLine two',
          fieldOfStudy: 'Mathematics',
          studyLevel: 'UNDERGRADUATE',
          yearOfStudy: 2,
          timezone: 'europe/london',
          languages: ['EN', 'bn', 'en'],
        })
        .expect(200);

      expect(res.body).toMatchObject({
        fullName: 'Alice Wonder',
        displayName: 'Alice W.',
        firstName: 'Alice',
        lastName: 'Wonder',
        headline: 'Teaches maths',
        bio: 'Line one\n\nLine two',
        fieldOfStudy: 'Mathematics',
        studyLevel: 'UNDERGRADUATE',
        yearOfStudy: 2,
        timezone: 'Europe/London',
        languages: ['en', 'bn'],
      });

      const stored = await prisma.profile.findUniqueOrThrow({
        where: { userId: users.alice.id },
      });
      expect(stored.timezone).toBe('Europe/London');
      expect(stored.languages).toEqual(['en', 'bn']);
    });

    it('clears optional fields with null or an empty string and leaves others untouched', async () => {
      const res = await as('alice')
        .patch('/api/v1/profiles/me')
        .send({ headline: null, lastName: '', yearOfStudy: null })
        .expect(200);

      expect(res.body).toMatchObject({
        headline: null,
        lastName: null,
        yearOfStudy: null,
        displayName: 'Alice W.',
      });
    });

    it('accepts an empty body without changing anything', async () => {
      const before = await prisma.profile.findUniqueOrThrow({
        where: { userId: users.alice.id },
      });
      await as('alice').patch('/api/v1/profiles/me').send({}).expect(200);
      const after = await prisma.profile.findUniqueOrThrow({
        where: { userId: users.alice.id },
      });
      expect(after.updatedAt).toEqual(before.updatedAt);
    });

    it.each([
      [{ fullName: 'A' }, 'fullName'],
      [{ fullName: null }, 'fullName'],
      [{ displayName: 'x'.repeat(61) }, 'displayName'],
      [{ bio: 'x'.repeat(1001) }, 'bio'],
      [{ yearOfStudy: 0 }, 'yearOfStudy'],
      [{ yearOfStudy: 11 }, 'yearOfStudy'],
      [{ studyLevel: 'MASTERS' }, 'studyLevel'],
      [{ timezone: 'Mars/Base' }, 'timezone'],
      [{ languages: ['english'] }, 'language'],
      [{ isDiscoverable: 'yes' }, 'isDiscoverable'],
    ])('rejects invalid input %j', async (body, expected) => {
      const res = await as('alice')
        .patch('/api/v1/profiles/me')
        .send(body)
        .expect(400);
      expect(res.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
      expect(JSON.stringify(res.body.message)).toContain(expected);
    });

    it.each([
      { email: 'hijack@example.com' },
      { avatarUrl: 'https://evil.example/a.png' },
      { universityId: UNKNOWN_ID },
      { userId: UNKNOWN_ID },
      { role: 'ADMIN' },
      { status: 'ACTIVE' },
      { passwordHash: '$argon2id$x' },
    ])(
      'rejects the non-editable field %j (no mass assignment)',
      async (body) => {
        const res = await as('alice')
          .patch('/api/v1/profiles/me')
          .send(body)
          .expect(400);
        expect(JSON.stringify(res.body.message)).toMatch(/should not exist/);
      },
    );

    it("never touches another student's profile", async () => {
      await as('alice')
        .patch('/api/v1/profiles/me')
        .send({ displayName: 'Only Alice' })
        .expect(200);
      const bob = await prisma.profile.findUniqueOrThrow({
        where: { userId: users.bob.id },
      });
      expect(bob.displayName).toBe('bob display');
      const aliceUser = await prisma.user.findUniqueOrThrow({
        where: { id: users.alice.id },
      });
      expect(aliceUser.email).toBe(users.alice.email);
      expect(aliceUser.role).toBe('STUDENT');
    });
  });

  // ─────────────────────────────── Public profiles ───────────────────────────────

  describe('GET /profiles/:userId', () => {
    it("shows another student's public profile without private fields", async () => {
      await prisma.profile.update({
        where: { userId: users.bob.id },
        data: { headline: 'Bob teaches things', languages: ['en'] },
      });
      const res = await as('alice')
        .get(`/api/v1/profiles/${users.bob.id}`)
        .expect(200);
      const body = res.body as Json;

      expect(body).toMatchObject({
        userId: users.bob.id,
        displayName: 'bob display',
        headline: 'Bob teaches things',
        languages: ['en'],
        university: {
          name: `E2E Profiles University ${run}`,
          shortName: 'E2EPU',
        },
        teaching: [],
        learning: [],
      });
      for (const key of [
        'email',
        'fullName',
        'firstName',
        'lastName',
        'isDiscoverable',
        'status',
        'updatedAt',
      ]) {
        expect(body).not.toHaveProperty(key);
      }
      expect(body.university).not.toHaveProperty('id');
      const text = JSON.stringify(body);
      expect(text).not.toContain(users.bob.email);
      expect(text).not.toContain('Legal bob Name');
      expect(text).not.toMatch(/argon2|passwordHash|token/i);
    });

    it.each(['hidden', 'pending', 'suspended'])(
      'returns the same 404 for a %s student as for an unknown id',
      async (who) => {
        const hidden = await as('alice')
          .get(`/api/v1/profiles/${users[who].id}`)
          .expect(404);
        const unknown = await as('alice')
          .get(`/api/v1/profiles/${UNKNOWN_ID}`)
          .expect(404);
        expect(hidden.body.code).toBe('PROFILE_NOT_FOUND');
        const strip = ({ timestamp: _t, path: _p, ...rest }: Json) => rest;
        expect(strip(hidden.body as Json)).toEqual(strip(unknown.body as Json));
      },
    );

    it('lets a hidden student preview their own public profile', async () => {
      const res = await as('hidden')
        .get(`/api/v1/profiles/${users.hidden.id}`)
        .expect(200);
      expect(res.body.userId).toBe(users.hidden.id);
      expect(res.body).not.toHaveProperty('email');
    });

    it('hides a profile as soon as the student turns discovery off', async () => {
      await as('bob')
        .patch('/api/v1/profiles/me')
        .send({ isDiscoverable: false })
        .expect(200);
      await as('alice').get(`/api/v1/profiles/${users.bob.id}`).expect(404);
      await as('bob')
        .patch('/api/v1/profiles/me')
        .send({ isDiscoverable: true })
        .expect(200);
      await as('alice').get(`/api/v1/profiles/${users.bob.id}`).expect(200);
    });

    it.each(['not-a-uuid', '123', "1'%20OR%20'1'='1"])(
      'rejects the malformed id %s with 400',
      async (id) => {
        const res = await as('alice').get(`/api/v1/profiles/${id}`).expect(400);
        expect(res.body.code).toBe('INVALID_ID');
      },
    );
  });

  // ─────────────────────────────── Skill catalogue ───────────────────────────────

  describe('GET /skills/categories', () => {
    it('lists active categories only, with the number of active skills', async () => {
      const res = await as('alice')
        .get('/api/v1/skills/categories')
        .expect(200);
      const list = res.body as Json[];

      const mine = list.find((c) => c.id === categoryId);
      expect(mine).toEqual({
        id: categoryId,
        name: `E2E Category ${run}`,
        slug: `e2e-category-${run}`,
        description: null,
        icon: 'code',
        sortOrder: 9999,
        skillCount: 5, // Retired is inactive
      });
      expect(list.some((c) => c.id === hiddenCategoryId)).toBe(false);
      const orders = list.map((c) => c.sortOrder as number);
      expect([...orders].sort((a, b) => a - b)).toEqual(orders);
      expect(Object.keys(mine as Json)).not.toContain('isActive');
    });
  });

  describe('GET /skills', () => {
    const search = (query: Json) =>
      as('alice').get('/api/v1/skills').query(query);

    it('filters by category and sorts by name', async () => {
      const res = await search({ categoryId }).expect(200);
      expect(res.body).toMatchObject({
        page: 1,
        pageSize: 20,
        total: 5,
        totalPages: 1,
      });
      expect((res.body.items as Json[]).map((s) => s.name)).toEqual(
        ['Alpha', 'Beta', 'Delta', 'Epsilon', 'Gamma'].map(
          (l) => `E2E ${run} ${l}`,
        ),
      );
      expect(res.body.items[0]).toEqual({
        id: skills.Alpha,
        name: `E2E ${run} Alpha`,
        slug: `e2e-${run}-alpha`,
        description: null,
        category: {
          id: categoryId,
          name: `E2E Category ${run}`,
          slug: `e2e-category-${run}`,
        },
      });
    });

    it('searches case-insensitively', async () => {
      const res = await search({ search: `e2e ${run} ALP` }).expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0].id).toBe(skills.Alpha);
    });

    it('excludes inactive skills and skills in inactive categories', async () => {
      const res = await search({ search: `E2E ${run}`, pageSize: 50 }).expect(
        200,
      );
      const ids = (res.body.items as Json[]).map((s) => s.id);
      expect(ids).not.toContain(skills.Retired);
      expect(ids).not.toContain(skills.Orphan);
      expect(res.body.total).toBe(5);

      const empty = await search({ categoryId: hiddenCategoryId }).expect(200);
      expect(empty.body).toMatchObject({ items: [], total: 0, totalPages: 0 });
    });

    it('paginates', async () => {
      const page1 = await search({ categoryId, pageSize: 2, page: 1 }).expect(
        200,
      );
      const page3 = await search({ categoryId, pageSize: 2, page: 3 }).expect(
        200,
      );
      const page4 = await search({ categoryId, pageSize: 2, page: 4 }).expect(
        200,
      );

      expect(page1.body).toMatchObject({
        page: 1,
        pageSize: 2,
        total: 5,
        totalPages: 3,
      });
      expect(page1.body.items).toHaveLength(2);
      expect(page3.body.items).toHaveLength(1);
      expect(page3.body.items[0].name).toBe(`E2E ${run} Gamma`);
      expect(page4.body.items).toEqual([]);
    });

    it('treats LIKE wildcards in the search text literally', async () => {
      for (const text of ['%', '_', '\\', `E2E_${run}`]) {
        const res = await search({ search: text, categoryId }).expect(200);
        expect(res.body.total).toBe(0);
      }
    });

    it.each([
      [{ page: 0 }],
      [{ page: 'abc' }],
      [{ pageSize: 51 }],
      [{ categoryId: 'not-a-uuid' }],
      [{ search: 'x'.repeat(101) }],
      [{ unknown: 'x' }],
    ])('rejects invalid query %j', async (query) => {
      await search(query).expect(400);
    });
  });

  // ─────────────────────────────── My listings ───────────────────────────────

  describe('my skill listings', () => {
    let teachAlpha: Listing;

    it('starts empty', async () => {
      const res = await as('alice').get('/api/v1/skills/me').expect(200);
      expect(res.body).toEqual({ teaching: [], learning: [] });
    });

    it('adds a teaching listing', async () => {
      const res = await addListing('alice', {
        skillId: skills.Alpha,
        type: 'TEACH',
        level: 'ADVANCED',
        description: '  Algebra help  ',
      }).expect(201);
      teachAlpha = res.body as Listing;

      expect(teachAlpha).toMatchObject({
        type: 'TEACH',
        level: 'ADVANCED',
        description: 'Algebra help',
        skill: {
          id: skills.Alpha,
          name: `E2E ${run} Alpha`,
          category: { id: categoryId },
        },
      });
      const row = await prisma.userSkill.findUniqueOrThrow({
        where: { id: teachAlpha.id },
      });
      expect(row.userId).toBe(users.alice.id);
    });

    it('adds learning listings (the same skill may be both taught and learned)', async () => {
      await addListing('alice', {
        skillId: skills.Beta,
        type: 'LEARN',
        level: 'BEGINNER',
      }).expect(201);
      await addListing('alice', {
        skillId: skills.Alpha,
        type: 'LEARN',
        level: 'EXPERT',
      }).expect(201);

      const res = await as('alice').get('/api/v1/skills/me').expect(200);
      expect((res.body.teaching as Listing[]).map((l) => l.skill.id)).toEqual([
        skills.Alpha,
      ]);
      expect((res.body.learning as Listing[]).map((l) => l.skill.id)).toEqual([
        skills.Alpha,
        skills.Beta,
      ]);
    });

    it('rejects a duplicate listing with 409 SKILL_ALREADY_LISTED', async () => {
      const res = await addListing('alice', {
        skillId: skills.Alpha,
        type: 'TEACH',
        level: 'BEGINNER',
      }).expect(409);
      expect(res.body.code).toBe('SKILL_ALREADY_LISTED');
      expect(
        await prisma.userSkill.count({ where: { userId: users.alice.id } }),
      ).toBe(3);
    });

    it.each([
      ['Retired', 'inactive skill'],
      ['Orphan', 'skill in an inactive category'],
    ])('rejects listing the %s skill (%s) with 404', async (label) => {
      const res = await addListing('alice', {
        skillId: skills[label],
        type: 'TEACH',
        level: 'BEGINNER',
      }).expect(404);
      expect(res.body.code).toBe('SKILL_NOT_FOUND');
    });

    it('rejects an unknown skill with 404 SKILL_NOT_FOUND', async () => {
      const res = await addListing('alice', {
        skillId: UNKNOWN_ID,
        type: 'TEACH',
        level: 'BEGINNER',
      }).expect(404);
      expect(res.body.code).toBe('SKILL_NOT_FOUND');
    });

    it.each([
      [{ type: 'TEACH', level: 'BEGINNER' }],
      [{ skillId: 'nope', type: 'TEACH', level: 'BEGINNER' }],
      [{ skillId: '__SKILL__', type: 'MENTOR', level: 'BEGINNER' }],
      [{ skillId: '__SKILL__', type: 'TEACH', level: 'GURU' }],
      [
        {
          skillId: '__SKILL__',
          type: 'TEACH',
          level: 'BEGINNER',
          description: 'x'.repeat(501),
        },
      ],
      [
        {
          skillId: '__SKILL__',
          type: 'TEACH',
          level: 'BEGINNER',
          userId: UNKNOWN_ID,
        },
      ],
    ])('rejects invalid input %j with 400', async (body: Json) => {
      const payload = {
        ...body,
        ...(body.skillId === '__SKILL__' ? { skillId: skills.Gamma } : {}),
      };
      await addListing('alice', payload).expect(400);
    });

    it('updates the level and description of an own listing', async () => {
      const res = await as('alice')
        .patch(`/api/v1/skills/me/${teachAlpha.id}`)
        .send({ level: 'EXPERT', description: '' })
        .expect(200);
      expect(res.body).toMatchObject({
        id: teachAlpha.id,
        level: 'EXPERT',
        description: null,
        type: 'TEACH',
      });
      expect(res.body.skill.id).toBe(skills.Alpha);
    });

    it('does not allow changing the skill or type of a listing', async () => {
      await as('alice')
        .patch(`/api/v1/skills/me/${teachAlpha.id}`)
        .send({ skillId: skills.Beta })
        .expect(400);
      await as('alice')
        .patch(`/api/v1/skills/me/${teachAlpha.id}`)
        .send({ type: 'LEARN' })
        .expect(400);
      await as('alice')
        .patch(`/api/v1/skills/me/${teachAlpha.id}`)
        .send({ level: 'WIZARD' })
        .expect(400);
    });

    it('returns 404 when another student tries to update or delete the listing', async () => {
      const update = await as('bob')
        .patch(`/api/v1/skills/me/${teachAlpha.id}`)
        .send({ level: 'BEGINNER' })
        .expect(404);
      const remove = await as('bob')
        .delete(`/api/v1/skills/me/${teachAlpha.id}`)
        .expect(404);
      expect(update.body.code).toBe('LISTING_NOT_FOUND');
      expect(remove.body.code).toBe('LISTING_NOT_FOUND');

      const row = await prisma.userSkill.findUniqueOrThrow({
        where: { id: teachAlpha.id },
      });
      expect(row.level).toBe('EXPERT');
    });

    it('returns 404 for unknown listings and 400 for malformed ids', async () => {
      await as('alice')
        .patch(`/api/v1/skills/me/${UNKNOWN_ID}`)
        .send({ level: 'BEGINNER' })
        .expect(404);
      await as('alice').delete(`/api/v1/skills/me/${UNKNOWN_ID}`).expect(404);
      const bad = await as('alice')
        .delete('/api/v1/skills/me/not-a-uuid')
        .expect(400);
      expect(bad.body.code).toBe('INVALID_ID');
    });

    it('shows active-skill listings on the public profile', async () => {
      // A listing whose skill is later retired by an admin stays on "my skills" but not on the public profile.
      const gamma = await addListing('alice', {
        skillId: skills.Gamma,
        type: 'TEACH',
        level: 'INTERMEDIATE',
      }).expect(201);
      await prisma.skill.update({
        where: { id: skills.Gamma },
        data: { isActive: false },
      });
      try {
        const res = await as('bob')
          .get(`/api/v1/profiles/${users.alice.id}`)
          .expect(200);
        expect((res.body.teaching as Listing[]).map((l) => l.skill.id)).toEqual(
          [skills.Alpha],
        );
        expect((res.body.learning as Listing[]).map((l) => l.skill.id)).toEqual(
          [skills.Alpha, skills.Beta],
        );

        const own = await as('alice').get('/api/v1/skills/me').expect(200);
        expect(
          (own.body.teaching as Listing[]).map((l) => l.skill.id),
        ).toContain(skills.Gamma);

        const me = await as('alice').get('/api/v1/profiles/me').expect(200);
        expect(me.body.teaching).toHaveLength(2);
      } finally {
        await prisma.skill.update({
          where: { id: skills.Gamma },
          data: { isActive: true },
        });
        await as('alice')
          .delete(`/api/v1/skills/me/${(gamma.body as Listing).id}`)
          .expect(204);
      }
    });

    it('deletes an own listing but never the global skill', async () => {
      await as('alice')
        .delete(`/api/v1/skills/me/${teachAlpha.id}`)
        .expect(204);

      expect(
        await prisma.userSkill.findUnique({ where: { id: teachAlpha.id } }),
      ).toBeNull();
      expect(
        await prisma.skill.findUnique({ where: { id: skills.Alpha } }),
      ).not.toBeNull();
      await as('alice')
        .delete(`/api/v1/skills/me/${teachAlpha.id}`)
        .expect(404);

      // It can be listed again afterwards.
      await addListing('alice', {
        skillId: skills.Alpha,
        type: 'TEACH',
        level: 'BEGINNER',
      }).expect(201);
    });

    it('enforces the listing limit', async () => {
      const { MAX_LISTINGS_PER_USER } =
        await import('../src/modules/skills/skills.errors.js');
      // Fill bob's listings directly up to the limit using this run's 5 skills x 2 types, then simulate the rest.
      const existing = await prisma.userSkill.count({
        where: { userId: users.bob.id },
      });
      expect(existing).toBe(0);
      const extra = await Promise.all(
        Array.from({ length: MAX_LISTINGS_PER_USER }, (_, i) =>
          prisma.skill.create({
            data: {
              name: `E2E ${run} Bulk ${i}`,
              slug: `e2e-${run}-bulk-${i}`,
              categoryId: hiddenCategoryId,
            },
          }),
        ),
      );
      await prisma.userSkill.createMany({
        data: extra.map((s) => ({
          userId: users.bob.id,
          skillId: s.id,
          type: 'LEARN' as const,
          level: 'BEGINNER' as const,
        })),
      });

      const res = await addListing('bob', {
        skillId: skills.Delta,
        type: 'TEACH',
        level: 'BEGINNER',
      }).expect(409);
      expect(res.body.code).toBe('LISTING_LIMIT_REACHED');

      await prisma.userSkill.deleteMany({ where: { userId: users.bob.id } });
    });
  });

  // ─────────────────────────────── Clean-up check ───────────────────────────────

  describe('isolation', () => {
    it('leaves the database exactly as it was (after cleanup)', async () => {
      await prisma.user.deleteMany({ where: { universityId } });
      await prisma.university.delete({ where: { id: universityId } });
      await prisma.skill.deleteMany({
        where: { categoryId: { in: categoryIds } },
      });
      await prisma.skillCategory.deleteMany({
        where: { id: { in: categoryIds } },
      });
      universityId = '';
      categoryIds.length = 0;

      expect(await countAll()).toEqual(countsBefore);
    });
  });
});
