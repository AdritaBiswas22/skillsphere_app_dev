import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import { CreditsService } from '../src/modules/credits/credits.service.js';
import { LAUNCHED } from '../src/modules/credits/launch.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { SessionsService } from '../src/modules/sessions/sessions.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  prepareTestDatabase,
  TEST_DATABASE_NAME,
} from './support/test-database.js';

/**
 * Learning credits and reviews end-to-end, on the isolated test database (the credit
 * history is permanent, so its students can't be deleted).
 *
 * Skipped until the Phase 11 schema is part of the project (docs/phase-11).
 */

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const DOMAIN = `credits-${run}.example`;
const skillName = `E2E Credits ${run}`;
const HOUR = 3_600_000;

type Json = Record<string, any>;

/** A whole-minute time, `hours` from now. */
function at(hours: number): string {
  const d = new Date(Date.now() + hours * HOUR);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

describe.skipIf(!LAUNCHED)(
  'Learning credits and reviews (e2e, test database)',
  () => {
    let app: INestApplication<App>;
    let prisma: PrismaService;
    let credits: CreditsService;
    let sessions: SessionsService;
    let universityId = '';
    let skillId = '';
    let passwordHash = '';
    let counter = 0;
    let savedDatabaseUrl: string | undefined;

    interface Student {
      id: string;
      token: string;
    }

    const api = () => request(app.getHttpServer());
    const patch = (who: Student, path: string, body: Json = {}) =>
      api()
        .patch(`/api/v1${path}`)
        .send(body)
        .set('Authorization', `Bearer ${who.token}`);

    /** [available, held] */
    async function balance(who: Student) {
      const { available, held } = await credits.balance(prisma, who.id);
      return [available, held];
    }

    async function student(): Promise<Student> {
      const email = `s${++counter}@${DOMAIN}`;
      const { id } = await prisma.user.create({
        data: {
          email,
          passwordHash,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          universityId,
          profile: { create: { fullName: email, displayName: email } },
          skills: { create: { skillId, type: 'TEACH', level: 'ADVANCED' } },
        },
      });
      const { body } = await api()
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200);
      return { id, token: body.accessToken };
    }
    const pair = async () => [await student(), await student()] as const;

    /** The learner asks; returns the request id. */
    async function ask(
      learner: Student,
      teacher: Student,
      hours: number,
      durationMinutes = 60,
    ): Promise<string> {
      const { body } = await api()
        .post('/api/v1/learning-requests')
        .set('Authorization', `Bearer ${learner.token}`)
        .send({
          recipientId: teacher.id,
          skillId,
          startsAt: at(hours),
          durationMinutes,
          timezone: 'Asia/Dhaka',
        })
        .expect(201);
      return body.id;
    }

    const accept = (teacher: Student, requestId: string) =>
      patch(teacher, `/learning-requests/${requestId}/accept`);

    async function book(
      learner: Student,
      teacher: Student,
      hours: number,
      durationMinutes = 60,
    ): Promise<string> {
      const requestId = await ask(learner, teacher, hours, durationMinutes);
      const { body } = await accept(teacher, requestId).expect(200);
      return body.session.id;
    }

    const propose = (
      who: Student,
      id: string,
      hours: number,
      durationMinutes: number,
    ) =>
      patch(who, `/sessions/${id}/reschedule`, {
        startsAt: at(hours),
        durationMinutes,
        timezone: 'Asia/Dhaka',
      }).expect(200);
    const acceptTime = (who: Student, id: string) =>
      patch(who, `/sessions/${id}/reschedule/accept`);

    const history = async (who: Student) =>
      (
        await prisma.$queryRaw<{ type: string }[]>`
        SELECT type::text FROM credit_transactions
         WHERE user_id = ${who.id}::uuid ORDER BY id`
      ).map((t) => t.type);

    /** A booked session that was planned to end this many hours ago. */
    async function ended(hoursAgo: number) {
      const [learner, teacher] = await pair();
      const id = await book(learner, teacher, 48);
      await moveTo(id, -hoursAgo - 1);
      return { learner, teacher, id };
    }
    /** Only tests can move a (1-hour) session to the past. */
    const moveTo = (id: string, hours: number) => {
      const start = Date.now() + hours * HOUR;
      return prisma.learningSession.update({
        where: { id },
        data: { startsAt: new Date(start), endsAt: new Date(start + HOUR) },
      });
    };
    const status = async (id: string) =>
      (await prisma.learningSession.findUniqueOrThrow({ where: { id } }))
        .status;
    const confirm = (who: Student, id: string) =>
      patch(who, `/sessions/${id}/complete`);
    const dispute = (who: Student, id: string, reason?: string) =>
      patch(who, `/sessions/${id}/dispute`, { reason });
    const get = (who: Student, path: string) =>
      api().get(`/api/v1${path}`).set('Authorization', `Bearer ${who.token}`);
    const review = (
      who: Student,
      sessionId: string,
      body: Json = { rating: 5 },
    ) =>
      api()
        .post(`/api/v1/sessions/${sessionId}/review`)
        .set('Authorization', `Bearer ${who.token}`)
        .send(body);
    const reviewsOf = async (who: Student, viewer = who, query = '') =>
      (await get(viewer, `/profiles/${who.id}/reviews${query}`).expect(200))
        .body;
    /** A session that both participants confirmed. */
    async function completed() {
      const session = await ended(1);
      await confirm(session.learner, session.id).expect(200);
      await confirm(session.teacher, session.id).expect(200);
      return session;
    }
    /** The texts of a student's notifications about this session, oldest first. */
    const notified = async (who: Student, entityId: string) =>
      (
        await prisma.notification.findMany({
          where: { userId: who.id, entityId },
          orderBy: { id: 'asc' },
        })
      ).map((n) => n.body);
    const nameOf = async (who: Student) =>
      (await prisma.profile.findUniqueOrThrow({ where: { userId: who.id } }))
        .displayName;
    const outcomes = (results: PromiseSettledResult<unknown>[]) =>
      results.map((r) => r.status).sort();

    async function startApp() {
      const { AppModule } = await import('../src/app.module.js');
      const { configureApp } = await import('../src/app.setup.js');
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      const started = moduleRef.createNestApplication({ logger: false });
      configureApp(started);
      return started.init();
    }

    /** Marks a request the way the launch marked the ones that existed then. */
    const sentBeforeLaunch = (requestId: string) =>
      prisma.$transaction([
        prisma.$executeRaw`ALTER TABLE learning_requests DISABLE TRIGGER learning_requests_launch_boundary`,
        prisma.$executeRaw`UPDATE learning_requests SET uses_credits = false WHERE id = ${requestId}::uuid`,
        prisma.$executeRaw`ALTER TABLE learning_requests ENABLE TRIGGER learning_requests_launch_boundary`,
      ]);

    beforeAll(async () => {
      const { testUrl } = await prepareTestDatabase();
      savedDatabaseUrl = process.env.DATABASE_URL;
      Object.assign(process.env, {
        DATABASE_URL: testUrl,
        MAIL_TRANSPORT: 'memory',
        THROTTLE_LIMIT: '100000',
        AUTH_THROTTLE_LIMIT: '100000',
        ACCOUNT_THROTTLE_LIMIT: '100000',
      });
      app = await startApp();
      prisma = app.get(PrismaService);
      sessions = app.get(SessionsService);
      credits = new CreditsService();
      const [{ db }] = await prisma.$queryRaw<
        { db: string }[]
      >`SELECT current_database() AS db`;
      if (db !== TEST_DATABASE_NAME)
        throw new Error(`connected to ${db}, not the test database`);

      passwordHash = await hashPassword(PASSWORD);
      const name = skillName;
      const slug = `e2e-credits-${run}`;
      universityId = (
        await prisma.university.create({
          data: {
            name,
            slug,
            country: 'BD',
            domains: { create: { domain: DOMAIN } },
          },
        })
      ).id;
      skillId = (
        await prisma.skill.create({
          data: { name, slug, category: { create: { name, slug } } },
        })
      ).id;
    });

    afterAll(async () => {
      await app?.close();
      if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = savedDatabaseUrl;
    });

    it('gives 10 credits once, when the university email is verified', async () => {
      const email = `new@${DOMAIN}`;
      await api()
        .post('/api/v1/auth/register')
        .send({
          fullName: 'New Student',
          email,
          password: PASSWORD,
          confirmPassword: PASSWORD,
        })
        .expect(202);
      const { id } = await prisma.user.findUniqueOrThrow({ where: { email } });
      const newcomer = { id, token: '' };
      expect(await balance(newcomer)).toEqual([0, 0]);

      const mail = app.get(MailService).outbox.find((m) => m.to === email);
      const token = /code in the app: (\S+)/.exec(mail!.text)![1];
      const verify = () =>
        api().post('/api/v1/auth/verify-email').send({ token });
      const answers = await Promise.all([verify(), verify(), verify()]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 400, 400]);
      await verify().expect(400);
      expect(await balance(newcomer)).toEqual([10, 0]);
      expect(await history(newcomer)).toEqual(['INITIAL_GRANT']);
    });

    it('holds the credits when a request is accepted, not when it is sent', async () => {
      const [learner, teacher] = await pair();
      const requestId = await ask(learner, teacher, 48, 15);
      expect(await balance(learner)).toEqual([10, 0]);
      // Two taps at once book and charge once.
      const answers = await Promise.all([
        accept(teacher, requestId),
        accept(teacher, requestId),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      await accept(teacher, requestId).expect(409);
      expect(await balance(learner)).toEqual([9.75, 0.25]);
      expect(await balance(teacher)).toEqual([10, 0]);
      expect(await history(learner)).toEqual(['INITIAL_GRANT', 'RESERVATION']);
    });

    it('refuses a session the learner cannot pay, without changing anything', async () => {
      const [learner, teacher] = await pair();
      await book(learner, teacher, 24, 240);
      await book(learner, teacher, 48, 240);
      const requestId = await ask(learner, teacher, 72, 135);
      const before = await prisma.notification.count({
        where: { userId: learner.id },
      });

      const { body } = await accept(teacher, requestId).expect(409);
      expect(body.code).toBe('NOT_ENOUGH_CREDITS');
      expect(
        await prisma.learningRequest.findUniqueOrThrow({
          where: { id: requestId },
          include: { session: true },
        }),
      ).toMatchObject({ status: 'PENDING', session: null });
      expect(await balance(learner)).toEqual([2, 8]);
      expect(
        await prisma.notification.count({ where: { userId: learner.id } }),
      ).toBe(before);
    });

    it('never spends the same credits twice when two teachers accept at once', async () => {
      const [learner, first] = await pair();
      const second = await student();
      await book(learner, first, 24, 240);
      const requests = [
        await ask(learner, first, 48, 240),
        await ask(learner, second, 72, 240),
      ];
      const answers = await Promise.all([
        accept(first, requests[0]),
        accept(second, requests[1]),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      expect(answers.find((a) => a.status === 409)!.body.code).toBe(
        'NOT_ENOUGH_CREDITS',
      );
      expect(await balance(learner)).toEqual([2, 8]);
    });

    it('adjusts the held credits only when a new time is accepted', async () => {
      const [learner, teacher] = await pair();
      const id = await book(learner, teacher, 48, 60);

      await propose(learner, id, 72, 150);
      expect(await balance(learner)).toEqual([9, 1]);
      const answers = await Promise.all([
        acceptTime(teacher, id),
        acceptTime(teacher, id),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      expect(await balance(learner)).toEqual([7.5, 2.5]);

      await propose(teacher, id, 96, 30);
      await acceptTime(learner, id).expect(200);
      expect(await balance(learner)).toEqual([9.5, 0.5]);

      await propose(teacher, id, 120, 30); // Same length: nothing to adjust.
      await acceptTime(learner, id).expect(200);
      await propose(teacher, id, 130, 240);
      await patch(learner, `/sessions/${id}/reschedule/decline`).expect(200);
      expect(await balance(learner)).toEqual([9.5, 0.5]);
      expect(await history(learner)).toEqual([
        'INITIAL_GRANT',
        'RESERVATION',
        'RESERVATION',
        'RELEASE',
      ]);
    });

    it('keeps the booking when the learner cannot pay for the new time', async () => {
      const [learner, teacher] = await pair();
      await book(learner, teacher, 24, 240);
      await book(learner, teacher, 48, 240);
      const id = await book(learner, teacher, 72, 60);
      await propose(teacher, id, 96, 135);
      const read = () =>
        prisma.learningSession.findUniqueOrThrow({ where: { id } });
      const before = await read();

      const { body } = await acceptTime(learner, id).expect(409);
      expect(body.code).toBe('NOT_ENOUGH_CREDITS');
      expect(await read()).toEqual(before);
      expect(await balance(learner)).toEqual([1, 9]);
    });

    it('keeps requests and sessions from before the launch free', async () => {
      const [learner, teacher] = await pair();
      const requestId = await ask(learner, teacher, 48, 60);
      await sentBeforeLaunch(requestId);

      const { body } = await accept(teacher, requestId).expect(200);
      await propose(learner, body.session.id, 72, 240);
      await acceptTime(teacher, body.session.id).expect(200);
      expect(await balance(learner)).toEqual([10, 0]);
      expect(await history(learner)).toEqual(['INITIAL_GRANT']);
    });

    // ─────────────────────────────── cancelling ───────────────────────────────

    it.each([
      [
        'learner, just over 24 hours before',
        'learner',
        24 * HOUR + 1,
        60,
        10,
        10,
      ],
      ['learner, exactly 24 hours before', 'learner', 24 * HOUR, 60, 9.5, 10.5],
      ['learner, 1 minute before', 'learner', 60_000, 15, 9.875, 10.125],
      ['teacher, 1 minute before', 'teacher', 60_000, 60, 10, 10],
    ] as const)(
      'cancelled by the %s',
      async (_name, who, before, minutes, learnerGets, teacherGets) => {
        const [learner, teacher] = await pair();
        const id = await book(learner, teacher, 48, minutes);
        const { startsAt } = await prisma.learningSession.findUniqueOrThrow({
          where: { id },
        });
        const by = who === 'learner' ? learner : teacher;
        const now = new Date(startsAt.getTime() - before);
        await sessions.cancel(by.id, id, {}, now);
        expect(await balance(learner)).toEqual([learnerGets, 0]);
        expect(await balance(teacher)).toEqual([teacherGets, 0]);
      },
    );

    it('refunds the agreed price and time, not a proposed one', async () => {
      const [learner, teacher] = await pair();
      const id = await book(learner, teacher, 10, 60);
      await propose(learner, id, 100, 240);
      await patch(learner, `/sessions/${id}/cancel`).expect(200);
      expect(await balance(learner)).toEqual([9.5, 0]);
      expect(await balance(teacher)).toEqual([10.5, 0]);
    });

    it('cancels and refunds once, also when both cancel at the same moment', async () => {
      const [learner, teacher] = await pair();
      const id = await book(learner, teacher, 48);
      const cancel = (who: Student) => patch(who, `/sessions/${id}/cancel`);
      const answers = await Promise.all([
        cancel(learner),
        cancel(teacher),
        cancel(learner),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409]);
      await cancel(learner).expect(409);
      expect(await balance(learner)).toEqual([10, 0]);
      expect(await history(learner)).toEqual([
        'INITIAL_GRANT',
        'RESERVATION',
        'REFUND',
      ]);
    });

    it('cannot be cancelled after the start', async () => {
      const { learner, teacher, id } = await ended(-0.5); // Still running.
      for (const who of [learner, teacher]) {
        const { body } = await patch(who, `/sessions/${id}/cancel`).expect(409);
        expect(body.code).toBe('SESSION_ALREADY_STARTED');
      }
      const view = await api()
        .get(`/api/v1/sessions/${id}`)
        .set('Authorization', `Bearer ${learner.token}`);
      expect(view.body).toMatchObject({
        canCancel: false,
        canComplete: false,
        canReportProblem: true,
      });
      expect(await balance(learner)).toEqual([9, 1]);
    });

    // ─────────────────────────────── completing ───────────────────────────────

    it('pays the teacher when both participants confirmed', async () => {
      const { learner, teacher, id } = await ended(1);
      await confirm(await student(), id).expect(404);

      for (let i = 0; i < 2; i++) {
        const { body } = await confirm(teacher, id).expect(200);
        expect(body).toMatchObject({
          status: 'SCHEDULED',
          confirmedByMe: true,
          confirmedByOther: false,
          canComplete: false,
        });
      }
      expect(await balance(learner)).toEqual([9, 1]);

      const { body } = await confirm(learner, id).expect(200);
      expect(body).toMatchObject({
        status: 'COMPLETED',
        completedBy: learner.id,
        confirmedByOther: true,
      });
      await confirm(learner, id).expect(409);
      expect(await balance(learner)).toEqual([9, 0]);
      expect(await balance(teacher)).toEqual([11, 0]);
    });

    it('settles once when both confirm at the same moment', async () => {
      const { learner, teacher, id } = await ended(1);
      await Promise.all(
        [learner, teacher, learner, teacher].map((who) => confirm(who, id)),
      );
      expect(await status(id)).toBe('COMPLETED');
      expect(await balance(learner)).toEqual([9, 0]);
      expect(await balance(teacher)).toEqual([11, 0]);
      expect(await history(teacher)).toEqual(['INITIAL_GRANT', 'TRANSFER']);
    });

    it('either cancels or completes, never both', async () => {
      const { learner, teacher, id } = await ended(1);
      await confirm(teacher, id).expect(200);
      // A late cancel request (it was sent before the start) meets the last confirmation.
      const results = await Promise.allSettled([
        sessions.cancel(teacher.id, id, {}, new Date(Date.now() - 3 * HOUR)),
        sessions.complete(learner.id, id),
      ]);
      expect(outcomes(results)).toEqual(['fulfilled', 'rejected']);
      const cancelled = (await status(id)) === 'CANCELLED';
      expect(await balance(learner)).toEqual([cancelled ? 10 : 9, 0]);
      expect(await balance(teacher)).toEqual([cancelled ? 10 : 11, 0]);
    });

    // ─────────────────────────────── automatic completion ───────────────────────────────

    it('completes by itself 24 hours after the planned end, once', async () => {
      const { learner, teacher, id } = await ended(23);
      const { endsAt } = await prisma.learningSession.findUniqueOrThrow({
        where: { id },
      });
      const day = new Date(endsAt.getTime() + 24 * HOUR);

      await sessions.completeDue(new Date(day.getTime() - 1));
      expect(await status(id)).toBe('SCHEDULED');

      await Promise.all([
        sessions.completeDue(day),
        sessions.completeDue(day),
        sessions.completeDue(day),
      ]);
      await sessions.completeDue(day);
      expect(
        await prisma.learningSession.findUniqueOrThrow({ where: { id } }),
      ).toMatchObject({ status: 'COMPLETED', completedById: null });
      expect(await balance(learner)).toEqual([9, 0]);
      expect(await balance(teacher)).toEqual([11, 0]);
    });

    it('ignores cancelled, completed and disputed sessions', async () => {
      const [learner, teacher] = await pair();
      const cancelled = await book(learner, teacher, 48);
      await patch(learner, `/sessions/${cancelled}/cancel`).expect(200);
      const disputed = await ended(30);
      await dispute(disputed.learner, disputed.id).expect(200);
      const completed = await ended(30);
      await confirm(completed.learner, completed.id).expect(200);
      await confirm(completed.teacher, completed.id).expect(200);

      await sessions.completeDue();
      expect(await status(cancelled)).toBe('CANCELLED');
      expect(await balance(learner)).toEqual([10, 0]);
      expect(await status(disputed.id)).toBe('SCHEDULED');
      expect(await balance(disputed.learner)).toEqual([9, 1]);
      expect(await balance(disputed.teacher)).toEqual([10, 0]);
      expect(await balance(completed.teacher)).toEqual([11, 0]);
    });

    it('catches up when the backend starts again', async () => {
      const { teacher, id } = await ended(100);
      expect(await status(id)).toBe('SCHEDULED');
      const restarted = await startApp();
      await vi.waitFor(async () => expect(await status(id)).toBe('COMPLETED'), {
        timeout: 10_000,
      });
      await restarted.close();
      expect(await balance(teacher)).toEqual([11, 0]);
    });

    // ─────────────────────────────── problems ───────────────────────────────

    it('holds the credits after either participant reported a problem', async () => {
      for (const reporter of ['learner', 'teacher'] as const) {
        const { learner, teacher, id } = await ended(1);
        const me = reporter === 'learner' ? learner : teacher;
        const other = reporter === 'learner' ? teacher : learner;
        await confirm(other, id).expect(200);

        const mine = await dispute(me, id, 'Nobody came').expect(200);
        expect(mine.body).toMatchObject({
          status: 'SCHEDULED',
          dispute: { reportedByMe: true, reason: 'Nobody came' },
          canComplete: false,
          canReportProblem: false,
        });
        const theirs = await api()
          .get(`/api/v1/sessions/${id}`)
          .set('Authorization', `Bearer ${other.token}`)
          .expect(200);
        expect(theirs.body.dispute).toMatchObject({
          reportedByMe: false,
          reason: null,
        });

        for (const answer of [
          await dispute(other, id).expect(409),
          await confirm(me, id).expect(409),
        ]) {
          expect(answer.body.code).toBe('SESSION_DISPUTED');
        }
        await patch(me, `/sessions/${id}/cancel`).expect(409);
        expect(await balance(learner)).toEqual([9, 1]);
        expect(await balance(teacher)).toEqual([10, 0]);
      }
    });

    it('refuses reports by outsiders, before the start and after completion', async () => {
      const [learner, teacher] = await pair();
      const outsider = await student();
      const id = await book(learner, teacher, 48);
      await dispute(outsider, id).expect(404);
      await api()
        .get(`/api/v1/sessions/${id}`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .expect(404);
      const early = await dispute(learner, id).expect(409);
      expect(early.body.code).toBe('SESSION_NOT_STARTED');

      await moveTo(id, -2);
      await confirm(learner, id).expect(200);
      await confirm(teacher, id).expect(200);
      await dispute(learner, id).expect(409);
    });

    it('either disputes or completes, never both', async () => {
      for (let i = 0; i < 5; i++) {
        const { learner, teacher, id } = await ended(30);
        await Promise.allSettled([
          sessions.completeDue(),
          sessions.reportProblem(learner.id, id, {}),
        ]);
        const completed = (await status(id)) === 'COMPLETED';
        expect(await balance(learner)).toEqual(completed ? [9, 0] : [9, 1]);
        expect(await balance(teacher)).toEqual([completed ? 11 : 10, 0]);
      }
    });

    // ─────────────────────────── what the app shows ───────────────────────────

    it('shows prices, the balance and the credit history', async () => {
      const [learner, teacher] = await pair();
      const summary = async (who: Student) =>
        (await get(who, '/credits').expect(200)).body;
      expect(await summary(learner)).toEqual({
        available: 10,
        held: 0,
        pricePerHour: 1,
      });

      // Sending a request takes nothing.
      const requestId = await ask(learner, teacher, 48, 90);
      const shown = await get(teacher, `/learning-requests/${requestId}`);
      expect(shown.body.creditCost).toBe(1.5);
      expect(await summary(learner)).toMatchObject({ available: 10, held: 0 });

      const { session } = (await accept(teacher, requestId).expect(200)).body;
      expect(session.creditCost).toBe(1.5);
      expect(await summary(learner)).toMatchObject({
        available: 8.5,
        held: 1.5,
      });
      const proposed = await propose(teacher, session.id, 50, 45);
      expect(proposed.body).toMatchObject({
        creditCost: 1.5,
        proposal: { creditCost: 0.75 },
      });

      const path = '/credits/transactions';
      const { body } = await get(learner, path).expect(200);
      expect(body).toMatchObject({ page: 1, total: 2, totalPages: 1 });
      expect(body.items).toMatchObject([
        {
          type: 'RESERVATION',
          availableChange: -1.5,
          heldChange: 1.5,
          session: { id: session.id, skillName: session.skill.name },
        },
        { type: 'INITIAL_GRANT', availableChange: 10, session: null },
      ]);
      const second = await get(learner, `${path}?pageSize=1&page=2`);
      expect(second.body).toMatchObject({ totalPages: 2 });
      expect(second.body.items).toEqual([body.items[1]]);
      // Only my own credits.
      expect((await get(teacher, path)).body.total).toBe(1);
      await api().get('/api/v1/credits').expect(401);
      await get(learner, `${path}?pageSize=51`).expect(400);
    });

    it('says who gets the credits, before and after cancelling', async () => {
      const [learner, teacher] = await pair();
      const early = await book(learner, teacher, 48);
      const late = await book(learner, teacher, 20);
      const back = { toLearner: 1, toTeacher: 0 };
      const half = { toLearner: 0.5, toTeacher: 0.5 };
      const shown = async (who: Student, id: string) =>
        (await get(who, `/sessions/${id}`)).body;
      expect((await shown(learner, early)).ifCancelledNow).toEqual(back);
      expect((await shown(learner, late)).ifCancelledNow).toEqual(half);
      expect(await shown(teacher, late)).toMatchObject({
        ifCancelledNow: back,
        settlement: null,
      });

      const { body } = await patch(learner, `/sessions/${late}/cancel`);
      expect(body).toMatchObject({ settlement: half, ifCancelledNow: null });
      expect((await shown(teacher, late)).settlement).toEqual(half);
      await patch(teacher, `/sessions/${early}/cancel`).expect(200);
      expect((await shown(learner, early)).settlement).toEqual(back);
      expect(await notified(teacher, late)).toContain(
        `${await nameOf(learner)} cancelled your ${skillName} session. You received 0.5 credits.`,
      );
      expect(await notified(learner, early)).toContain(
        `${await nameOf(teacher)} cancelled your ${skillName} session. You got 1 credit back.`,
      );
      const done = await completed();
      expect((await shown(done.learner, done.id)).settlement).toEqual({
        toLearner: 0,
        toTeacher: 1,
      });
    });

    it('notifies the other participant about confirmations, once each', async () => {
      const { learner, teacher, id } = await ended(1);
      const before = (await notified(learner, id)).length;
      await confirm(learner, id).expect(200);
      await confirm(learner, id).expect(200); // A repeated tap.
      const asked = `${await nameOf(learner)} confirmed that your ${skillName} session took place.`;
      expect(await notified(teacher, id)).toEqual([asked]);
      expect(await notified(learner, id)).toHaveLength(before);

      await Promise.all([confirm(teacher, id), confirm(teacher, id)]);
      expect(await notified(teacher, id)).toEqual([asked]);
      expect((await notified(learner, id)).slice(before)).toEqual([
        `${await nameOf(teacher)} also confirmed your ${skillName} session.`,
      ]);
    });

    it('notifies the other participant about a problem, without the reason', async () => {
      const { learner, teacher, id } = await ended(1);
      const before = (await notified(learner, id)).length;
      await dispute(learner, id, 'Nobody came.').expect(200);
      await dispute(learner, id, 'Nobody came.').expect(409);
      expect(await notified(teacher, id)).toEqual([
        `${await nameOf(learner)} reported a problem with your ${skillName} session.`,
      ]);
      expect(await notified(learner, id)).toHaveLength(before);
    });

    it('notifies both participants once about an automatic completion', async () => {
      const { learner, teacher, id } = await ended(25);
      await Promise.all([sessions.completeDue(), sessions.completeDue()]);
      await sessions.completeDue();
      const text = `Your ${skillName} session was completed automatically.`;
      for (const who of [learner, teacher]) {
        expect((await notified(who, id)).filter((t) => t === text)).toEqual([
          text,
        ]);
      }
    });

    it('shows requests from before the launch as free', async () => {
      const [learner, teacher] = await pair();
      const requestId = await ask(learner, teacher, 48);
      await sentBeforeLaunch(requestId);
      const shown = await get(learner, `/learning-requests/${requestId}`);
      expect(shown.body.creditCost).toBe(0);
      const { session } = (await accept(teacher, requestId).expect(200)).body;
      const { body } = await propose(learner, session.id, 50, 120);
      expect(body).toMatchObject({
        creditCost: 0,
        proposal: { creditCost: 0 },
      });
    });

    // ─────────────────────────────── reviews ───────────────────────────────

    it('lets both participants review each other, independently and publicly', async () => {
      const { learner, teacher, id } = await completed();
      expect((await get(learner, `/sessions/${id}`)).body.canReview).toBe(true);
      expect(await reviewsOf(teacher)).toMatchObject({
        averageRating: null,
        total: 0,
        items: [],
      });

      const created = await review(learner, id, {
        rating: 5,
        comment: '  Very patient!  ',
      }).expect(201);
      expect(created.body).toMatchObject({
        rating: 5,
        comment: 'Very patient!',
        reviewer: { userId: learner.id },
      });
      await review(teacher, id, { rating: 1 }).expect(201);
      expect((await get(learner, `/sessions/${id}`)).body.canReview).toBe(
        false,
      );

      // Each one is on the other's profile, for every student to see.
      const visitor = await student();
      const aboutTeacher = await reviewsOf(teacher, visitor);
      expect(aboutTeacher).toMatchObject({ averageRating: 5, total: 1 });
      expect(aboutTeacher.items).toEqual([created.body]);
      expect(await reviewsOf(learner, visitor)).toMatchObject({
        averageRating: 1,
        total: 1,
        items: [{ rating: 1, comment: null, reviewer: { userId: teacher.id } }],
      });
      // Nothing about the session itself.
      expect(Object.keys(created.body).sort()).toEqual([
        'comment',
        'createdAt',
        'id',
        'rating',
        'reviewer',
      ]);
      expect(JSON.stringify(aboutTeacher)).not.toContain(id);
      expect(JSON.stringify(aboutTeacher)).not.toContain('email');
    });

    it('accepts 1 to 5 whole stars and at most 1000 characters', async () => {
      const { learner, teacher, id } = await completed();
      for (const body of [
        ...[0, 6, 4.5, '5', 'five', null, true].map((rating) => ({ rating })),
        {},
        { rating: 5, comment: 'x'.repeat(1001) },
        { rating: 5, comment: 7 },
        { rating: 5, revieweeId: learner.id }, // You can't choose whom.
      ]) {
        await review(learner, id, body).expect(400);
      }
      expect((await reviewsOf(teacher)).total).toBe(0);
      const comment = 'x'.repeat(1000);
      const { body } = await review(learner, id, { rating: 3, comment });
      expect(body.comment).toBe(comment);
      const blank = await review(teacher, id, { rating: 4, comment: '  ' });
      expect(blank.body).toMatchObject({ rating: 4, comment: null });
    });

    it('only accepts reviews of completed and paid sessions', async () => {
      const refused = async (who: Student, id: string) => {
        const { body } = await review(who, id).expect(409);
        expect(body.code).toBe('SESSION_NOT_COMPLETED');
      };
      const [learner, teacher] = await pair();
      const cancelled = await book(learner, teacher, 48);
      await refused(learner, cancelled); // Still planned.
      await patch(learner, `/sessions/${cancelled}/cancel`).expect(200);
      await refused(learner, cancelled);

      const disputed = await ended(1);
      await dispute(disputed.learner, disputed.id).expect(200);
      await refused(disputed.teacher, disputed.id);

      // Confirmed once: the credits are still held.
      const waiting = await ended(1);
      await confirm(waiting.teacher, waiting.id).expect(200);
      expect(await balance(waiting.learner)).toEqual([9, 1]);
      await refused(waiting.learner, waiting.id);
      // The database doesn't even allow "completed" without the payment.
      await expect(
        prisma.learningSession.update({
          where: { id: waiting.id },
          data: {
            status: 'COMPLETED',
            completedAt: new Date(Date.now() + 48 * HOUR),
          },
        }),
      ).rejects.toThrow('do not match');
    });

    it('refuses outsiders, self-reviews and second reviews', async () => {
      const { learner, teacher, id } = await completed();
      await review(await student(), id).expect(404);
      await expect(
        prisma.$executeRaw`
        INSERT INTO reviews (id, session_id, reviewer_id, reviewee_id, rating)
        VALUES (uuidv7(), ${id}::uuid, ${learner.id}::uuid, ${learner.id}::uuid, 5)`,
      ).rejects.toThrow('Only the participants');

      const answers = await Promise.all(
        [5, 4, 3, 2].map((rating) => review(learner, id, { rating })),
      );
      expect(answers.map((a) => a.status).sort()).toEqual([201, 409, 409, 409]);
      const { body } = await review(learner, id).expect(409);
      expect(body.code).toBe('ALREADY_REVIEWED');
      expect((await reviewsOf(teacher)).total).toBe(1);

      for (const method of ['patch', 'put', 'delete'] as const) {
        await api()
          [method](`/api/v1/sessions/${id}/review`)
          .set('Authorization', `Bearer ${learner.token}`)
          .expect(404);
      }
    });

    it('calculates the average and lists the newest reviews first, in pages', async () => {
      const teacher = await student();
      const writers: Student[] = [];
      for (const rating of [5, 4, 4]) {
        const learner = await student();
        const id = await book(learner, teacher, 48);
        await moveTo(id, -2);
        await confirm(learner, id).expect(200);
        await confirm(teacher, id).expect(200);
        await review(learner, id, { rating }).expect(201);
        writers.push(learner);
      }
      const first = await reviewsOf(teacher, writers[0], '?pageSize=2');
      expect(first).toMatchObject({
        averageRating: 4.3,
        total: 3,
        totalPages: 2,
      });
      const second = await reviewsOf(teacher, teacher, '?pageSize=2&page=2');
      const order = [...first.items, ...second.items];
      expect(order.map((r: Json) => r.reviewer.userId)).toEqual(
        writers.map((w) => w.id).reverse(),
      );
      await get(teacher, `/profiles/${teacher.id}/reviews?pageSize=51`).expect(
        400,
      );
    });

    it('respects hidden profiles', async () => {
      const { learner, teacher, id } = await completed();
      const visitor = await student();
      await review(learner, id).expect(201);
      const hide = (who: Student) =>
        patch(who, '/profiles/me', { isDiscoverable: false }).expect(200);

      await hide(learner); // The review stays, without the writer's name.
      expect(await reviewsOf(teacher, visitor)).toMatchObject({
        total: 1,
        items: [{ reviewer: null }],
      });
      await hide(teacher);
      await get(visitor, `/profiles/${teacher.id}/reviews`).expect(404);
      expect((await reviewsOf(teacher)).total).toBe(1);
      await api().get(`/api/v1/profiles/${teacher.id}/reviews`).expect(401);
    });
  },
);
