import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import type {
  UserSkillType,
  UserStatus,
} from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Learning requests + sessions end-to-end: the real app, real HTTP and the
 * real local database (including its CHECKs, composite FK and overlap trigger).
 *
 * Isolation: every run creates its own fictional university, category, skills
 * and students. Cleanup deletes this run's sessions, then requests, then users
 * (foreign keys are RESTRICT), and the last test checks row counts.
 */

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const UNKNOWN_ID = '01900000-0000-7000-8000-000000000000';
const HOUR = 3_600_000;

type Json = Record<string, unknown>;

/** A whole-minute ISO time `hours` from now (UTC "Z" form). */
function at(hours: number): string {
  const d = new Date(Date.now() + hours * HOUR);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

describe('Learning requests & sessions (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let countsBefore: Record<string, number>;
  let passwordHash: string;
  let universityId = '';
  let categoryId = '';
  const skill: Record<string, string> = {};
  const users: Record<string, { id: string; token?: string }> = {};
  /** The first request of the run (Lena -> Tom, Alpha, +48h), booked by the conflict tests. */
  let firstRequestId = '';

  const api = () => request(app.getHttpServer());
  const as = (who: string) => {
    const auth = `Bearer ${users[who].token}`;
    return {
      get: (url: string, query: Json = {}) =>
        api().get(url).query(query).set('Authorization', auth),
      post: (url: string, body: Json = {}) =>
        api().post(url).send(body).set('Authorization', auth),
      patch: (url: string, body: Json = {}) =>
        api().patch(url).send(body).set('Authorization', auth),
    };
  };

  const countAll = async () => ({
    users: await prisma.user.count(),
    profiles: await prisma.profile.count(),
    universities: await prisma.university.count(),
    skills: await prisma.skill.count(),
    skillCategories: await prisma.skillCategory.count(),
    userSkills: await prisma.userSkill.count(),
    learningRequests: await prisma.learningRequest.count(),
    learningSessions: await prisma.learningSession.count(),
  });

  async function student(
    key: string,
    options: {
      teaches?: string[];
      status?: UserStatus;
      discoverable?: boolean;
      listings?: [string, UserSkillType][];
    } = {},
  ) {
    const user = await prisma.user.create({
      data: {
        email: `${key.toLowerCase()}.${run}@e2e-book-${run}.example`,
        passwordHash,
        status: options.status ?? 'ACTIVE',
        emailVerifiedAt: new Date(),
        universityId,
        profile: {
          create: {
            fullName: `Secret Legal ${key} ${run}`,
            displayName: `${key} ${run}`,
            isDiscoverable: options.discoverable ?? true,
          },
        },
        skills: {
          create: (options.teaches ?? []).map((label) => ({
            skillId: skill[label],
            type: 'TEACH' as const,
            level: 'ADVANCED' as const,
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

  const newRequest = (
    from: string,
    to: string,
    label: string,
    startHours: number,
    extra: Json = {},
  ) =>
    as(from).post('/api/v1/learning-requests', {
      recipientId: users[to].id,
      skillId: skill[label],
      startsAt: at(startHours),
      durationMinutes: 60,
      timezone: 'Europe/London',
      ...extra,
    });

  /** Sends and accepts a request; returns the session body. */
  async function book(
    from: string,
    to: string,
    label: string,
    startHours: number,
  ) {
    const created = await newRequest(from, to, label, startHours).expect(201);
    const accepted = await as(to)
      .patch(`/api/v1/learning-requests/${created.body.id}/accept`)
      .expect(200);
    return accepted.body.session as Json & { id: string };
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

    universityId = (
      await prisma.university.create({
        data: {
          name: `E2E Booking University ${run}`,
          slug: `e2e-booking-university-${run}`,
          country: 'GB',
        },
      })
    ).id;
    categoryId = (
      await prisma.skillCategory.create({
        data: {
          name: `E2E Booking Category ${run}`,
          slug: `e2e-booking-cat-${run}`,
        },
      })
    ).id;
    for (const [label, isActive] of [
      ['Alpha', true],
      ['Beta', true],
      ['Gamma', true],
      ['Retired', false],
    ] as const) {
      skill[label] = (
        await prisma.skill.create({
          data: {
            name: `E2E${run} ${label}`,
            slug: `e2e-book-${label.toLowerCase()}-${run}`,
            categoryId,
            isActive,
          },
        })
      ).id;
    }

    await student('Lena'); // learner
    await student('Tom', { teaches: ['Alpha', 'Beta', 'Retired'] }); // teacher
    await student('Sam', { teaches: ['Alpha'] }); // second teacher
    await student('Hana', { teaches: ['Alpha'], discoverable: false }); // hidden
    await student('Susi', { teaches: ['Alpha'], status: 'SUSPENDED' });
    await student('Otto'); // outsider
    for (const key of ['Lena', 'Tom', 'Sam', 'Hana', 'Otto']) await login(key);
  });

  afterAll(async () => {
    if (prisma && universityId) {
      const ids = Object.values(users).map((u) => u.id);
      await prisma.learningSession.deleteMany({
        where: { OR: [{ teacherId: { in: ids } }, { learnerId: { in: ids } }] },
      });
      await prisma.learningRequest.deleteMany({
        where: {
          OR: [{ requesterId: { in: ids } }, { recipientId: { in: ids } }],
        },
      });
      await prisma.user.deleteMany({ where: { universityId } });
      await prisma.university.delete({ where: { id: universityId } });
      await prisma.skill.deleteMany({ where: { categoryId } });
      await prisma.skillCategory.delete({ where: { id: categoryId } });
    }
    await app?.close();
  });

  const PRIVATE =
    /"(email|fullName|firstName|lastName|passwordHash|status":"(ACTIVE|SUSPENDED)|isDiscoverable|emailVerifiedAt)"/;

  // ─────────────────────────────── auth ───────────────────────────────

  it.each([
    ['post', '/api/v1/learning-requests'],
    ['get', '/api/v1/learning-requests/received'],
    ['get', '/api/v1/learning-requests/sent'],
    ['get', `/api/v1/learning-requests/${UNKNOWN_ID}`],
    ['patch', `/api/v1/learning-requests/${UNKNOWN_ID}/accept`],
    ['patch', `/api/v1/learning-requests/${UNKNOWN_ID}/reject`],
    ['patch', `/api/v1/learning-requests/${UNKNOWN_ID}/cancel`],
    ['get', '/api/v1/sessions'],
    ['get', `/api/v1/sessions/${UNKNOWN_ID}`],
    ['patch', `/api/v1/sessions/${UNKNOWN_ID}/reschedule`],
    ['patch', `/api/v1/sessions/${UNKNOWN_ID}/reschedule/accept`],
    ['patch', `/api/v1/sessions/${UNKNOWN_ID}/reschedule/decline`],
    ['patch', `/api/v1/sessions/${UNKNOWN_ID}/reschedule/withdraw`],
    ['patch', `/api/v1/sessions/${UNKNOWN_ID}/cancel`],
    ['patch', `/api/v1/sessions/${UNKNOWN_ID}/complete`],
  ] as const)('%s %s requires sign-in', async (method, url) => {
    const res = await api()[method](url).expect(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });

  // ─────────────────────────────── creating requests ───────────────────────────────

  describe('POST /learning-requests', () => {
    it('creates a pending request with public participant cards only', async () => {
      const res = await newRequest('Lena', 'Tom', 'Alpha', 48, {
        message: '  Hi Tom!\n\nI am a beginner.  ',
        location: '  Online   (Zoom) ',
        timezone: 'europe/london',
      }).expect(201);
      expect(res.body).toMatchObject({
        status: 'PENDING',
        myRole: 'REQUESTER',
        skill: {
          id: skill.Alpha,
          name: `E2E${run} Alpha`,
          category: { id: categoryId },
        },
        requester: { userId: users.Lena.id, displayName: `Lena ${run}` },
        recipient: { userId: users.Tom.id, displayName: `Tom ${run}` },
        message: 'Hi Tom!\n\nI am a beginner.',
        location: 'Online (Zoom)',
        timezone: 'Europe/London',
        durationMinutes: 60,
        sessionId: null,
        canCancel: true,
        canAccept: false,
      });
      expect(new Date(res.body.proposedStartsAt).toISOString()).toBe(at(48));
      expect(JSON.stringify(res.body)).not.toMatch(PRIVATE);
      expect(JSON.stringify(res.body)).not.toContain('Secret Legal');
      firstRequestId = res.body.id as string;
    });

    it('stores the instant in UTC whatever offset was sent', async () => {
      const utc = new Date(at(60));
      const local = new Date(utc.getTime() + 5.5 * HOUR); // same instant written as +05:30
      const iso = `${local.toISOString().slice(0, 16)}+05:30`;
      const res = await as('Lena')
        .post('/api/v1/learning-requests', {
          recipientId: users.Tom.id,
          skillId: skill.Beta,
          startsAt: iso,
          durationMinutes: 30,
          timezone: 'Asia/Kolkata',
        })
        .expect(201);
      expect(new Date(res.body.proposedStartsAt).toISOString()).toBe(
        utc.toISOString(),
      );
      expect(res.body).toMatchObject({
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
      });
      await as('Lena')
        .patch(`/api/v1/learning-requests/${res.body.id}/cancel`)
        .expect(200);
    });

    it('refuses requests to yourself', async () => {
      const res = await newRequest('Tom', 'Tom', 'Alpha', 48).expect(400);
      expect(res.body.code).toBe('CANNOT_REQUEST_SELF');
    });

    it('gives the same 404 for hidden, suspended and unknown recipients', async () => {
      const bodies: Json[] = [];
      for (const target of ['Hana', 'Susi']) {
        const res = await newRequest('Lena', target, 'Alpha', 72).expect(404);
        bodies.push(res.body as Json);
      }
      const unknown = await as('Lena')
        .post('/api/v1/learning-requests', {
          recipientId: UNKNOWN_ID,
          skillId: skill.Alpha,
          startsAt: at(72),
          durationMinutes: 60,
          timezone: 'UTC',
        })
        .expect(404);
      bodies.push(unknown.body as Json);
      const strip = ({ timestamp: _t, ...rest }: Json) => rest;
      expect(bodies.map(strip)).toEqual(Array(3).fill(strip(bodies[0])));
      expect(bodies[0].code).toBe('RECIPIENT_NOT_AVAILABLE');
    });

    it('requires a skill the recipient actually teaches (and that is active)', async () => {
      const notTaught = await newRequest('Lena', 'Tom', 'Gamma', 72).expect(
        400,
      );
      expect(notTaught.body.code).toBe('SKILL_NOT_TAUGHT');
      const inactive = await newRequest('Lena', 'Tom', 'Retired', 72).expect(
        400,
      );
      expect(inactive.body.code).toBe('SKILL_NOT_TAUGHT');
    });

    it('prevents duplicate pending requests, also when sent at the same moment', async () => {
      const dup = await newRequest('Lena', 'Tom', 'Alpha', 90).expect(409);
      expect(dup.body.code).toBe('REQUEST_ALREADY_PENDING');

      const [a, b] = await Promise.all([
        newRequest('Otto', 'Sam', 'Alpha', 100),
        newRequest('Otto', 'Sam', 'Alpha', 101),
      ]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([201, 409]);
      expect(
        await prisma.learningRequest.count({
          where: {
            requesterId: users.Otto.id,
            recipientId: users.Sam.id,
            status: 'PENDING',
          },
        }),
      ).toBe(1);
      const created = a.status === 201 ? a : b;
      await as('Otto')
        .patch(`/api/v1/learning-requests/${created.body.id}/cancel`)
        .expect(200);
    });

    it.each([
      [{ startsAt: at(-2) }, 'INVALID_SESSION_TIME'],
      [{ startsAt: at(24 * 400) }, 'INVALID_SESSION_TIME'],
      [
        { startsAt: at(48).replace(':00.000Z', ':30.000Z') },
        'INVALID_SESSION_TIME',
      ],
      [{ startsAt: at(48).replace('Z', '') }, undefined],
      [{ startsAt: 'tomorrow' }, undefined],
      [{ durationMinutes: 20 }, undefined],
      [{ durationMinutes: 300 }, undefined],
      [{ durationMinutes: 0 }, undefined],
      [{ timezone: 'Mars/Base' }, undefined],
      [{ message: 'x'.repeat(501) }, undefined],
      [{ location: 'x'.repeat(201) }, undefined],
      [{ status: 'ACCEPTED' }, undefined],
      [{ requesterId: UNKNOWN_ID }, undefined],
      [{ skillId: 'not-a-uuid' }, undefined],
    ])('rejects invalid input %j', async (extra, code) => {
      const res = await newRequest('Lena', 'Sam', 'Alpha', 120, extra).expect(
        400,
      );
      if (code) expect(res.body.code).toBe(code);
    });

    it('a hidden student may send a request; the recipient sees their public card', async () => {
      const res = await newRequest('Hana', 'Sam', 'Alpha', 130).expect(201);
      const received = await as('Sam')
        .get('/api/v1/learning-requests/received')
        .expect(200);
      const item = (received.body.items as Json[]).find(
        (r) => r.id === res.body.id,
      ) as Json;
      expect(item).toMatchObject({
        myRole: 'RECIPIENT',
        requester: { displayName: `Hana ${run}` },
        canAccept: true,
      });
      expect(JSON.stringify(item)).not.toMatch(PRIVATE);
      await as('Hana')
        .patch(`/api/v1/learning-requests/${res.body.id}/cancel`)
        .expect(200);
    });

    it('limits pending requests per student', async () => {
      const { MAX_PENDING_SENT_REQUESTS } =
        await import('../src/modules/learning-requests/learning-requests.service.js');
      const already = await prisma.learningRequest.count({
        where: { requesterId: users.Otto.id, status: 'PENDING' },
      });
      // Fill Otto's pending quota directly (fixture), then one more via the API must fail.
      const fillers = await Promise.all(
        Array.from({ length: MAX_PENDING_SENT_REQUESTS - already }, (_, i) =>
          prisma.skill.create({
            data: {
              name: `E2E${run} Filler ${i}`,
              slug: `e2e-book-filler-${i}-${run}`,
              categoryId,
            },
          }),
        ),
      );
      const start = new Date(at(500));
      await prisma.learningRequest.createMany({
        data: fillers.map((s) => ({
          requesterId: users.Otto.id,
          recipientId: users.Tom.id,
          skillId: s.id,
          proposedStartsAt: start,
          proposedEndsAt: new Date(start.getTime() + HOUR),
          timezone: 'UTC',
        })),
      });
      const res = await newRequest('Otto', 'Tom', 'Beta', 140).expect(409);
      expect(res.body.code).toBe('PENDING_REQUEST_LIMIT');
      await prisma.learningRequest.deleteMany({
        where: { skillId: { in: fillers.map((f) => f.id) } },
      });
    });
  });

  // ─────────────────────────────── lists & access ───────────────────────────────

  describe('viewing requests', () => {
    it('shows received and sent lists to the right people only', async () => {
      const received = await as('Tom')
        .get('/api/v1/learning-requests/received', { status: 'PENDING' })
        .expect(200);
      expect(
        (received.body.items as Json[]).some(
          (r) => (r.requester as Json).userId === users.Lena.id,
        ),
      ).toBe(true);
      const sent = await as('Lena')
        .get('/api/v1/learning-requests/sent')
        .expect(200);
      expect(sent.body.total).toBeGreaterThan(0);
      expect(
        (sent.body.items as Json[]).every((r) => r.myRole === 'REQUESTER'),
      ).toBe(true);
      const outsider = await as('Otto')
        .get('/api/v1/learning-requests/received')
        .expect(200);
      expect(outsider.body.total).toBe(0);
    });

    it("hides other students' requests (404, not 403)", async () => {
      const [pending] = (
        await as('Tom')
          .get('/api/v1/learning-requests/received', { status: 'PENDING' })
          .expect(200)
      ).body.items as Json[];
      const res = await as('Otto')
        .get(`/api/v1/learning-requests/${pending.id as string}`)
        .expect(404);
      expect(res.body.code).toBe('LEARNING_REQUEST_NOT_FOUND');
      await as('Otto')
        .patch(`/api/v1/learning-requests/${pending.id as string}/accept`)
        .expect(404);
    });

    it('validates list queries', async () => {
      await as('Tom')
        .get('/api/v1/learning-requests/received', { status: 'DONE' })
        .expect(400);
      await as('Tom')
        .get('/api/v1/learning-requests/received', { pageSize: 51 })
        .expect(400);
      await as('Tom').get('/api/v1/learning-requests/not-a-uuid').expect(400);
    });
  });

  // ─────────────────────────────── accept / reject / cancel ───────────────────────────────

  describe('request lifecycle', () => {
    it('only the recipient can accept; accepting books the session for both', async () => {
      const req = await newRequest('Lena', 'Sam', 'Alpha', 200).expect(201);
      const notMine = await as('Lena')
        .patch(`/api/v1/learning-requests/${req.body.id}/accept`)
        .expect(403);
      expect(notMine.body.code).toBe('NOT_REQUEST_RECIPIENT');

      const res = await as('Sam')
        .patch(`/api/v1/learning-requests/${req.body.id}/accept`)
        .expect(200);
      expect(res.body.request).toMatchObject({
        status: 'ACCEPTED',
        canAccept: false,
        canCancel: false,
      });
      expect(res.body.request.sessionId).toBe(res.body.session.id);
      expect(res.body.session).toMatchObject({
        status: 'SCHEDULED',
        myRole: 'TEACHER',
        teacher: { userId: users.Sam.id },
        learner: { userId: users.Lena.id },
        durationMinutes: 60,
        timezone: 'Europe/London',
        canCancel: true,
        canComplete: false,
      });

      const learnerView = await as('Lena')
        .get(`/api/v1/sessions/${res.body.session.id}`)
        .expect(200);
      expect(learnerView.body).toMatchObject({
        myRole: 'LEARNER',
        startsAt: res.body.session.startsAt,
      });

      for (const [who, action, code] of [
        ['Sam', 'accept', 'REQUEST_NOT_PENDING'],
        ['Sam', 'reject', 'REQUEST_NOT_PENDING'],
        ['Lena', 'cancel', 'REQUEST_NOT_PENDING'],
      ] as const) {
        const again = await as(who)
          .patch(`/api/v1/learning-requests/${req.body.id}/${action}`)
          .expect(409);
        expect(again.body.code).toBe(code);
      }
    });

    it('two simultaneous accepts create exactly one session', async () => {
      const req = await newRequest('Otto', 'Sam', 'Alpha', 210).expect(201);
      const [a, b] = await Promise.all([
        as('Sam').patch(`/api/v1/learning-requests/${req.body.id}/accept`),
        as('Sam').patch(`/api/v1/learning-requests/${req.body.id}/accept`),
      ]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
      expect(
        await prisma.learningSession.count({
          where: { requestId: req.body.id },
        }),
      ).toBe(1);
    });

    it('the recipient can reject with a reason; the requester can cancel', async () => {
      const r1 = await newRequest('Otto', 'Tom', 'Alpha', 220).expect(201);
      const rejected = await as('Tom')
        .patch(`/api/v1/learning-requests/${r1.body.id}/reject`, {
          reason: '  Busy that week ',
        })
        .expect(200);
      expect(rejected.body).toMatchObject({
        status: 'REJECTED',
        responseMessage: 'Busy that week',
      });

      const r2 = await newRequest('Otto', 'Tom', 'Alpha', 230).expect(201);
      const notRequester = await as('Tom')
        .patch(`/api/v1/learning-requests/${r2.body.id}/cancel`)
        .expect(403);
      expect(notRequester.body.code).toBe('NOT_REQUEST_REQUESTER');
      const notRecipient = await as('Otto')
        .patch(`/api/v1/learning-requests/${r2.body.id}/reject`)
        .expect(403);
      expect(notRecipient.body.code).toBe('NOT_REQUEST_RECIPIENT');
      const cancelled = await as('Otto')
        .patch(`/api/v1/learning-requests/${r2.body.id}/cancel`)
        .expect(200);
      expect(cancelled.body).toMatchObject({
        status: 'CANCELLED',
        canCancel: false,
      });
      // Cancelled/rejected requests can never be accepted afterwards.
      await as('Tom')
        .patch(`/api/v1/learning-requests/${r2.body.id}/accept`)
        .expect(409);
      await as('Tom')
        .patch(`/api/v1/learning-requests/${r1.body.id}/accept`)
        .expect(409);
      // ... and they don't block a new request for the same skill.
      const again = await newRequest('Otto', 'Tom', 'Alpha', 240).expect(201);
      await as('Otto')
        .patch(`/api/v1/learning-requests/${again.body.id}/cancel`)
        .expect(200);
    });

    it('a request whose time has passed cannot be accepted', async () => {
      const req = await newRequest('Otto', 'Tom', 'Beta', 250).expect(201);
      await prisma.learningRequest.update({
        where: { id: req.body.id },
        data: {
          proposedStartsAt: new Date(Date.now() - 2 * HOUR),
          proposedEndsAt: new Date(Date.now() - HOUR),
        },
      });
      const view = await as('Tom')
        .get(`/api/v1/learning-requests/${req.body.id}`)
        .expect(200);
      expect(view.body).toMatchObject({
        isExpired: true,
        canAccept: false,
        canReject: true,
      });
      const res = await as('Tom')
        .patch(`/api/v1/learning-requests/${req.body.id}/accept`)
        .expect(409);
      expect(res.body.code).toBe('REQUEST_TIME_PASSED');
      expect(
        (
          await prisma.learningRequest.findUniqueOrThrow({
            where: { id: req.body.id },
          })
        ).status,
      ).toBe('PENDING');
      await as('Tom')
        .patch(`/api/v1/learning-requests/${req.body.id}/reject`)
        .expect(200);
    });
  });

  // ─────────────────────────────── conflicts ───────────────────────────────

  describe('scheduling conflicts', () => {
    let lenaTom: Json & { id: string };

    beforeAll(async () => {
      // Book the very first request (Lena -> Tom, Alpha, +48h).
      const res = await as('Tom')
        .patch(`/api/v1/learning-requests/${firstRequestId}/accept`)
        .expect(200);
      lenaTom = res.body.session as Json & { id: string };
    });

    it('both participants see the same booking', async () => {
      const tom = await as('Tom').get('/api/v1/sessions').expect(200);
      const lena = await as('Lena').get('/api/v1/sessions').expect(200);
      const t = (tom.body.items as Json[]).find(
        (s) => s.id === lenaTom.id,
      ) as Json;
      const l = (lena.body.items as Json[]).find(
        (s) => s.id === lenaTom.id,
      ) as Json;
      expect(t).toMatchObject({
        startsAt: l.startsAt,
        endsAt: l.endsAt,
        myRole: 'TEACHER',
      });
      expect(l.myRole).toBe('LEARNER');
      await as('Otto').get(`/api/v1/sessions/${lenaTom.id}`).expect(404);
    });

    it("refuses a request that clashes with the requester's own session", async () => {
      const res = await newRequest('Lena', 'Sam', 'Alpha', 48.5).expect(409);
      expect(res.body.code).toBe('SESSION_CONFLICT');
    });

    it("refuses to accept when it clashes with the recipient's session (request stays pending)", async () => {
      const req = await newRequest('Otto', 'Tom', 'Beta', 48.25).expect(201);
      const res = await as('Tom')
        .patch(`/api/v1/learning-requests/${req.body.id}/accept`)
        .expect(409);
      expect(res.body.code).toBe('SESSION_CONFLICT');
      const after = await as('Otto')
        .get(`/api/v1/learning-requests/${req.body.id}`)
        .expect(200);
      expect(after.body).toMatchObject({ status: 'PENDING', sessionId: null });
      await as('Otto')
        .patch(`/api/v1/learning-requests/${req.body.id}/cancel`)
        .expect(200);
    });

    it('two simultaneous bookings for the same teacher: exactly one wins', async () => {
      const a = await newRequest('Otto', 'Sam', 'Alpha', 300).expect(201);
      const b = await newRequest('Hana', 'Sam', 'Alpha', 300.5).expect(201); // overlaps a
      const [ra, rb] = await Promise.all([
        as('Sam').patch(`/api/v1/learning-requests/${a.body.id}/accept`),
        as('Sam').patch(`/api/v1/learning-requests/${b.body.id}/accept`),
      ]);
      expect([ra.status, rb.status].sort((x, y) => x - y)).toEqual([200, 409]);
      const loser = ra.status === 409 ? ra : rb;
      expect(loser.body.code).toBe('SESSION_CONFLICT');
      // The losing request stays PENDING; withdraw it so later tests start clean.
      const [loserId, loserFrom] =
        ra.status === 409 ? [a.body.id, 'Otto'] : [b.body.id, 'Hana'];
      await as(loserFrom)
        .patch(`/api/v1/learning-requests/${loserId}/cancel`)
        .expect(200);
      const samSessions = await prisma.learningSession.count({
        where: {
          teacherId: users.Sam.id,
          status: 'SCHEDULED',
          startsAt: { gte: new Date(at(299)), lte: new Date(at(301)) },
        },
      });
      expect(samSessions).toBe(1);
    });

    it('the database trigger rejects overlaps even outside the API', async () => {
      const req = await newRequest('Otto', 'Tom', 'Alpha', 400).expect(201);
      await prisma.learningRequest.update({
        where: { id: req.body.id },
        data: { status: 'ACCEPTED', respondedAt: new Date() },
      });
      const error: unknown = await prisma.learningSession
        .create({
          data: {
            requestId: req.body.id,
            teacherId: users.Tom.id,
            learnerId: users.Otto.id,
            skillId: skill.Alpha,
            startsAt: new Date(lenaTom.startsAt as string),
            endsAt: new Date(lenaTom.endsAt as string),
            timezone: 'UTC',
          },
        })
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(error).not.toBeNull();
      // The API's error mapping recognises the real driver error (-> 409 SESSION_CONFLICT).
      const { isOverlapViolation } =
        await import('../src/modules/sessions/booking-db.js');
      expect(isOverlapViolation(error)).toBe(true);
    });
  });

  // ─────────────────────────────── rescheduling ───────────────────────────────

  describe('rescheduling', () => {
    let session: Json & { id: string };
    const url = () => `/api/v1/sessions/${session.id}`;

    beforeAll(async () => {
      session = await book('Lena', 'Tom', 'Beta', 600);
    });

    it('a proposal keeps the booking until the other participant confirms', async () => {
      const res = await as('Lena')
        .patch(`${url()}/reschedule`, {
          startsAt: at(610),
          durationMinutes: 90,
          timezone: 'UTC',
        })
        .expect(200);
      expect(res.body.startsAt).toBe(session.startsAt);
      expect(res.body.proposal).toMatchObject({
        proposedByMe: true,
        durationMinutes: 90,
        timezone: 'UTC',
      });
      expect(res.body).toMatchObject({
        canWithdrawProposal: true,
        canRespondToProposal: false,
      });

      const tom = await as('Tom').get(url()).expect(200);
      expect(tom.body.proposal).toMatchObject({ proposedByMe: false });
      expect(tom.body).toMatchObject({
        canRespondToProposal: true,
        canProposeReschedule: false,
      });

      const own = await as('Lena')
        .patch(`${url()}/reschedule/accept`)
        .expect(403);
      expect(own.body.code).toBe('NOT_PROPOSAL_RECIPIENT');
      const counter = await as('Tom')
        .patch(`${url()}/reschedule`, {
          startsAt: at(620),
          durationMinutes: 60,
          timezone: 'UTC',
        })
        .expect(409);
      expect(counter.body.code).toBe('RESCHEDULE_PENDING_FROM_OTHER');
      const notProposer = await as('Tom')
        .patch(`${url()}/reschedule/withdraw`)
        .expect(403);
      expect(notProposer.body.code).toBe('NOT_PROPOSER');
    });

    it('declining or withdrawing removes the proposal; the booking is unchanged', async () => {
      const declined = await as('Tom')
        .patch(`${url()}/reschedule/decline`)
        .expect(200);
      expect(declined.body).toMatchObject({
        proposal: null,
        startsAt: session.startsAt,
      });
      await as('Tom').patch(`${url()}/reschedule/decline`).expect(409);

      await as('Tom')
        .patch(`${url()}/reschedule`, {
          startsAt: at(630),
          durationMinutes: 60,
          timezone: 'UTC',
        })
        .expect(200);
      const withdrawn = await as('Tom')
        .patch(`${url()}/reschedule/withdraw`)
        .expect(200);
      expect(withdrawn.body.proposal).toBeNull();
    });

    it('refuses the same time, the past, and times that clash', async () => {
      const same = await as('Lena')
        .patch(`${url()}/reschedule`, {
          startsAt: session.startsAt as string,
          durationMinutes: 60,
          timezone: 'UTC',
        })
        .expect(400);
      expect(same.body.code).toBe('SAME_TIME');
      const past = await as('Lena')
        .patch(`${url()}/reschedule`, {
          startsAt: at(-1),
          durationMinutes: 60,
          timezone: 'UTC',
        })
        .expect(400);
      expect(past.body.code).toBe('INVALID_SESSION_TIME');

      // Lena's own clash (her Alpha session with Tom at +48h) is refused when proposing.
      const mine = await as('Lena')
        .patch(`${url()}/reschedule`, {
          startsAt: at(48),
          durationMinutes: 60,
          timezone: 'UTC',
        })
        .expect(409);
      expect(mine.body.code).toBe('SESSION_CONFLICT');

      // A clash for the OTHER participant is caught when they accept.
      await book('Otto', 'Tom', 'Alpha', 700); // Tom is busy at +700h
      await as('Lena')
        .patch(`${url()}/reschedule`, {
          startsAt: at(700),
          durationMinutes: 60,
          timezone: 'UTC',
        })
        .expect(200);
      const clash = await as('Tom')
        .patch(`${url()}/reschedule/accept`)
        .expect(409);
      expect(clash.body.code).toBe('SESSION_CONFLICT');
      const unchanged = await as('Lena').get(url()).expect(200);
      expect(unchanged.body.startsAt).toBe(session.startsAt);
      await as('Lena').patch(`${url()}/reschedule/withdraw`).expect(200);
    });

    it('accepting a proposal moves the booking for both', async () => {
      await as('Tom')
        .patch(`${url()}/reschedule`, {
          startsAt: at(650),
          durationMinutes: 45,
          timezone: 'Asia/Dhaka',
        })
        .expect(200);
      const res = await as('Lena')
        .patch(`${url()}/reschedule/accept`)
        .expect(200);
      expect(res.body).toMatchObject({
        proposal: null,
        durationMinutes: 45,
        timezone: 'Asia/Dhaka',
      });
      expect(new Date(res.body.startsAt).toISOString()).toBe(at(650));
      const tom = await as('Tom').get(url()).expect(200);
      expect(tom.body.startsAt).toBe(res.body.startsAt);
    });
  });

  // ─────────────────────────────── cancel & complete ───────────────────────────────

  describe('cancellation and completion', () => {
    it('either participant can cancel; it shows as cancelled for both', async () => {
      const s = await book('Otto', 'Sam', 'Alpha', 800);
      const res = await as('Otto')
        .patch(`/api/v1/sessions/${s.id}/cancel`, { reason: 'Exam that day' })
        .expect(200);
      expect(res.body).toMatchObject({
        status: 'CANCELLED',
        cancelledBy: users.Otto.id,
        cancellationReason: 'Exam that day',
        canCancel: false,
      });
      const samCancelled = await as('Sam')
        .get('/api/v1/sessions', { view: 'cancelled' })
        .expect(200);
      expect((samCancelled.body.items as Json[]).map((x) => x.id)).toContain(
        s.id,
      );
      const samUpcoming = await as('Sam')
        .get('/api/v1/sessions', { view: 'upcoming' })
        .expect(200);
      expect((samUpcoming.body.items as Json[]).map((x) => x.id)).not.toContain(
        s.id,
      );

      const again = await as('Sam')
        .patch(`/api/v1/sessions/${s.id}/cancel`)
        .expect(409);
      expect(again.body.code).toBe('SESSION_NOT_SCHEDULED');
      await as('Sam')
        .patch(`/api/v1/sessions/${s.id}/reschedule`, {
          startsAt: at(810),
          durationMinutes: 60,
          timezone: 'UTC',
        })
        .expect(409);
      await as('Otto').patch(`/api/v1/sessions/${s.id}/complete`).expect(409);
    });

    it('completion: only after the end, by a participant; then it is history for both', async () => {
      const s = await book('Hana', 'Sam', 'Alpha', 900);
      const early = await as('Hana')
        .patch(`/api/v1/sessions/${s.id}/complete`)
        .expect(409);
      expect(early.body.code).toBe('SESSION_NOT_ENDED');

      // Fixture: move the session into the past (the API never allows booking in the past).
      await prisma.learningSession.update({
        where: { id: s.id },
        data: {
          startsAt: new Date(Date.now() - 2 * HOUR),
          endsAt: new Date(Date.now() - HOUR),
        },
      });
      const ended = await as('Sam').get(`/api/v1/sessions/${s.id}`).expect(200);
      expect(ended.body).toMatchObject({
        hasEnded: true,
        canComplete: true,
        canProposeReschedule: false,
      });
      await as('Otto').patch(`/api/v1/sessions/${s.id}/complete`).expect(404);

      const done = await as('Hana')
        .patch(`/api/v1/sessions/${s.id}/complete`)
        .expect(200);
      expect(done.body).toMatchObject({
        status: 'COMPLETED',
        completedBy: users.Hana.id,
        canComplete: false,
        canCancel: false,
      });
      expect(done.body.completedAt).toBeTruthy();
      for (const who of ['Hana', 'Sam']) {
        const history = await as(who)
          .get('/api/v1/sessions', { view: 'completed' })
          .expect(200);
        expect((history.body.items as Json[]).map((x) => x.id)).toContain(s.id);
      }
      await as('Sam').patch(`/api/v1/sessions/${s.id}/complete`).expect(409);
      const noCancel = await as('Sam')
        .patch(`/api/v1/sessions/${s.id}/cancel`)
        .expect(409);
      expect(noCancel.body.code).toBe('SESSION_NOT_SCHEDULED');
    });

    it('session responses contain no private data', async () => {
      const res = await as('Lena')
        .get('/api/v1/sessions', { view: 'all' })
        .expect(200);
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(PRIVATE);
      expect(text).not.toContain('Secret Legal');
      expect(text).not.toContain('@e2e-book');
    });

    it('validates session queries and ids', async () => {
      await as('Lena').get('/api/v1/sessions', { view: 'mine' }).expect(400);
      const bad = await as('Lena')
        .get('/api/v1/sessions/not-a-uuid')
        .expect(400);
      expect(bad.body.code).toBe('INVALID_ID');
      await as('Lena')
        .patch(`/api/v1/sessions/${UNKNOWN_ID}/cancel`)
        .expect(404);
    });
  });

  it('leaves the database as it was (after cleanup)', async () => {
    const ids = Object.values(users).map((u) => u.id);
    await prisma.learningSession.deleteMany({
      where: { OR: [{ teacherId: { in: ids } }, { learnerId: { in: ids } }] },
    });
    await prisma.learningRequest.deleteMany({
      where: {
        OR: [{ requesterId: { in: ids } }, { recipientId: { in: ids } }],
      },
    });
    await prisma.user.deleteMany({ where: { universityId } });
    await prisma.university.delete({ where: { id: universityId } });
    await prisma.skill.deleteMany({ where: { categoryId } });
    await prisma.skillCategory.delete({ where: { id: categoryId } });
    universityId = '';
    expect(await countAll()).toEqual(countsBefore);
  });
});
