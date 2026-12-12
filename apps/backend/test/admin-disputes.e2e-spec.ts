import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication, LoggerService } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import {
  AUDIT_PRIVATE_NOTE_KEY,
  RESOLUTION_LAUNCHED,
} from '../src/modules/admin/disputes/resolution-launch.js';
import { NotificationEvents } from '../src/modules/notifications/notification-events.js';
import { SessionsService } from '../src/modules/sessions/sessions.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  prepareTestDatabase,
  TEST_DATABASE_NAME,
} from './support/test-database.js';

/**
 * Admin disputes end-to-end: list and detail (Phase 12.4B) and the decision
 * (Phase 12.4C), with the real application, real logins and JWTs, on the
 * isolated test database.
 *
 * With today's schema the endpoints must not exist. With the Phase 11 + 12
 * schema (temporary copies only, see docs/phase-12) the disputes are created
 * through the real API (book, move to the past, report a problem) and decided
 * through the real resolve endpoint.
 *
 * Isolation: unique email addresses, university and skill per run. Credit rows
 * and audit entries are permanent by design, so (as in credits.e2e-spec.ts)
 * this run's students and sessions stay in the test database.
 */

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const DOMAIN = `e2e-disputes-${run}.example`;
const skillName = `E2E Disputes ${run}`;
const HOUR = 3_600_000;
const BASE = '/api/v1/admin/disputes';

type Json = Record<string, any>;

interface Account {
  id: string;
  token: string;
}

/** A whole-minute time, `hours` from now. */
function at(hours: number): string {
  const d = new Date(Date.now() + hours * HOUR);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

describe('Admin disputes (e2e, test database)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let savedDatabaseUrl: string | undefined;
  let passwordHash = '';
  let universityId = '';
  let skillId = '';
  let counter = 0;
  let admin: Account;
  /** Everything the backend logs, and the open sockets to close at the end. */
  const log: string[] = [];
  const sockets: Socket[] = [];

  const api = () => request(app.getHttpServer());
  const get = (who: Account | null, path = '') => {
    const call = api().get(`${BASE}${path}`);
    return who ? call.set('Authorization', `Bearer ${who.token}`) : call;
  };

  async function account(role: 'STUDENT' | 'ADMIN'): Promise<Account> {
    const n = ++counter;
    const email = `${role.toLowerCase()}${n}@${DOMAIN}`;
    const { id } = await prisma.user.create({
      data: {
        email,
        passwordHash,
        role,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        universityId,
        profile: {
          create: { fullName: email, displayName: `${role} ${n} ${run}` },
        },
        ...(role === 'STUDENT'
          ? {
              skills: { create: { skillId, type: 'TEACH', level: 'ADVANCED' } },
            }
          : {}),
      },
    });
    const { body } = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return { id, token: body.accessToken };
  }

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
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const keep = (...parts: unknown[]) => {
      log.push(parts.map(String).join(' '));
    };
    const logger: LoggerService = { log: keep, warn: keep, error: keep };
    app = moduleRef.createNestApplication({ logger });
    configureApp(app);
    // Listening, so a real Socket.IO client can connect like an open app.
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
    const [{ db }] = await prisma.$queryRaw<
      { db: string }[]
    >`SELECT current_database() AS db`;
    if (db !== TEST_DATABASE_NAME)
      throw new Error(`connected to ${db}, not the test database`);

    passwordHash = await hashPassword(PASSWORD);
    universityId = (
      await prisma.university.create({
        data: {
          name: skillName,
          slug: `e2e-disputes-${run}`,
          country: 'BD',
          domains: { create: { domain: DOMAIN } },
        },
      })
    ).id;
    skillId = (
      await prisma.skill.create({
        data: {
          name: skillName,
          slug: `e2e-disputes-${run}`,
          category: {
            create: { name: skillName, slug: `e2e-disputes-${run}` },
          },
        },
      })
    ).id;
    admin = await account('ADMIN');
  });

  afterAll(async () => {
    // Before the launch nothing permanent refers to this run's rows: remove them.
    if (prisma && !RESOLUTION_LAUNCHED) {
      await prisma.user.deleteMany({
        where: { email: { endsWith: `@${DOMAIN}` } },
      });
      await prisma.skill.deleteMany({ where: { id: skillId } });
      await prisma.skillCategory.deleteMany({
        where: { slug: `e2e-disputes-${run}` },
      });
      await prisma.university.deleteMany({ where: { id: universityId } });
    }
    for (const socket of sockets) socket.disconnect();
    await app?.close();
    if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDatabaseUrl;
  });

  describe.runIf(!RESOLUTION_LAUNCHED)('before the Phase 12 launch', () => {
    it('has no dispute endpoints, not even for an administrator', async () => {
      await get(null).expect(404);
      await get(admin).expect(404);
      await get(admin, `/${randomUUID()}`).expect(404);
      await api()
        .post(`${BASE}/${randomUUID()}/resolve`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ outcome: 'SPLIT', note: 'Decided.' })
        .expect(404);
    });
  });

  describe.runIf(RESOLUTION_LAUNCHED)('after the Phase 12 launch', () => {
    const patch = (who: Account, path: string, body: Json = {}) =>
      api()
        .patch(`/api/v1${path}`)
        .send(body)
        .set('Authorization', `Bearer ${who.token}`);

    /** A booked session (the learner asks, the teacher accepts). */
    async function book(
      learner: Account,
      teacher: Account,
      free = false,
      minutes = 60,
    ) {
      const { body: asked } = await api()
        .post('/api/v1/learning-requests')
        .set('Authorization', `Bearer ${learner.token}`)
        .send({
          recipientId: teacher.id,
          skillId,
          startsAt: at(48),
          durationMinutes: minutes,
          timezone: 'Asia/Dhaka',
        })
        .expect(201);
      if (free) {
        // Marked the way the launch marks requests that existed before it.
        await prisma.$transaction([
          prisma.$executeRaw`ALTER TABLE learning_requests DISABLE TRIGGER learning_requests_launch_boundary`,
          prisma.$executeRaw`UPDATE learning_requests SET uses_credits = false WHERE id = ${asked.id}::uuid`,
          prisma.$executeRaw`ALTER TABLE learning_requests ENABLE TRIGGER learning_requests_launch_boundary`,
        ]);
      }
      const { body } = await patch(
        teacher,
        `/learning-requests/${asked.id}/accept`,
      ).expect(200);
      return body.session.id as string;
    }

    interface Case {
      id: string;
      teacher: Account;
      learner: Account;
      reason: string;
    }

    /** A session that started 2 hours ago, with a problem reported. */
    async function disputed(
      by: 'learner' | 'teacher' = 'learner',
      free = false,
      minutes = 60,
    ): Promise<Case> {
      const [learner, teacher] = [
        await account('STUDENT'),
        await account('STUDENT'),
      ];
      const id = await book(learner, teacher, free, minutes);
      const start = Date.now() - 2 * HOUR;
      await prisma.learningSession.update({
        where: { id },
        data: {
          startsAt: new Date(start),
          endsAt: new Date(start + minutes * 60_000),
        },
      });
      const reason = `Reason-${run}-${++counter}: nobody came`;
      await patch(
        by === 'learner' ? learner : teacher,
        `/sessions/${id}/dispute`,
        {
          reason,
        },
      ).expect(200);
      return { id, teacher, learner, reason };
    }

    const SHARE = { LEARNER_REFUNDED: 0, SPLIT: 0.5, TEACHER_PAID: 1 } as const;

    /** A request to the resolve endpoint (Phase 12.4C). */
    const resolve = (who: Account | null, id: string, body: Json) => {
      const call = api().post(`${BASE}/${id}/resolve`).send(body);
      return who ? call.set('Authorization', `Bearer ${who.token}`) : call;
    };

    /** A decision through the real endpoint. */
    async function decide(
      c: Case,
      outcome: keyof typeof SHARE,
      note: string,
      privateNote?: string,
    ) {
      await resolve(admin, c.id, { outcome, note, privateNote }).expect(200);
    }

    /** Every item of a list, across all pages. */
    async function all(state: 'open' | 'resolved'): Promise<Json[]> {
      const items: Json[] = [];
      for (let page = 1; ; page++) {
        const { body } = await get(
          admin,
          `?state=${state}&page=${page}&pageSize=50`,
        ).expect(200);
        items.push(...body.items);
        if (page >= body.totalPages) {
          expect(items).toHaveLength(body.total);
          return items;
        }
      }
    }
    const ids = (items: Json[], mine: string[]) =>
      items.map((i) => i.sessionId).filter((id) => mine.includes(id));

    /** What these endpoints must never change, as one fingerprint. */
    const fingerprint = async () =>
      (
        await prisma.$queryRaw<Json[]>`SELECT
          (SELECT md5(string_agg(s::text, ',' ORDER BY id)) FROM learning_sessions s) AS sessions,
          (SELECT md5(string_agg(t::text, ',' ORDER BY id)) FROM credit_transactions t) AS credits,
          (SELECT md5(string_agg(a::text, ',' ORDER BY id)) FROM admin_audit_log a) AS audit,
          (SELECT COUNT(*)::int FROM notifications) AS notifications`
      )[0];

    let open1: Case;
    let open2: Case;
    let byTeacher: Case;
    let free: Case;
    let split: Case;
    let refunded: Case;
    let paid: Case;
    let undisputed = '';

    beforeAll(async () => {
      open1 = await disputed();
      open2 = await disputed();
      byTeacher = await disputed('teacher');
      free = await disputed('learner', true);
      split = await disputed();
      refunded = await disputed();
      paid = await disputed();
      await decide(refunded, 'LEARNER_REFUNDED', 'The session did not happen.');
      await decide(
        split,
        'SPLIT',
        'Both were late.',
        'Checked the chat history.',
      );
      await decide(paid, 'TEACHER_PAID', 'The session took place.');
      undisputed = await book(
        await account('STUDENT'),
        await account('STUDENT'),
      );
    });

    describe('access', () => {
      it('refuses signed-out callers and students on both endpoints', async () => {
        const student = await account('STUDENT');
        for (const path of ['', `/${open1.id}`]) {
          const anonymous = await get(null, path).expect(401);
          expect(anonymous.body.message).not.toContain('Reason');
          const refused = await get(student, path).expect(403);
          expect(refused.body.code).toBe('ROLE_NOT_ALLOWED');
          // The participants themselves are students too.
          await get(open1.learner, path).expect(403);
        }
      });

      it('reads the role and status from the database on every request', async () => {
        const other = await account('ADMIN');
        await get(other).expect(200);
        await get(other, `/${open1.id}`).expect(200);

        await prisma.user.update({
          where: { id: other.id },
          data: { role: 'STUDENT' },
        });
        expect((await get(other).expect(403)).body.code).toBe(
          'ROLE_NOT_ALLOWED',
        );

        await prisma.user.update({
          where: { id: other.id },
          data: { role: 'ADMIN', status: 'SUSPENDED' },
        });
        await get(other).expect(401);
        await get(other, `/${open1.id}`).expect(401);
      });
    });

    describe('list', () => {
      it('shows open disputes oldest first, without resolved ones', async () => {
        const mine = [open1, open2, byTeacher, free, split, refunded, paid].map(
          (c) => c.id,
        );
        expect(ids(await all('open'), mine)).toEqual([
          open1.id,
          open2.id,
          byTeacher.id,
          free.id,
        ]);
        // The default is the open list.
        const { body } = await get(admin, '?pageSize=50').expect(200);
        expect(body.items.every((i: Json) => i.state === 'OPEN')).toBe(true);
      });

      it('shows resolved disputes newest decision first, with outcome and decider', async () => {
        const mine = [open1.id, split.id, refunded.id, paid.id];
        const items = await all('resolved');
        expect(ids(items, mine)).toEqual([paid.id, split.id, refunded.id]);
        const item = items.find((i) => i.sessionId === split.id)!;
        expect(item).toMatchObject({
          state: 'RESOLVED',
          outcome: 'SPLIT',
          resolvedBy: {
            userId: admin.id,
            displayName: expect.stringContaining('ADMIN'),
          },
          creditCost: 1,
          reportedBy: 'LEARNER',
          skill: { id: skillId, name: skillName },
        });
        expect(item.resolvedAt).toEqual(expect.any(String));
      });

      it('shows both participants and who reported the problem', async () => {
        const item = (await all('open')).find(
          (i) => i.sessionId === byTeacher.id,
        )!;
        expect(item).toMatchObject({
          reportedBy: 'TEACHER',
          teacher: {
            userId: byTeacher.teacher.id,
            university: { name: skillName },
          },
          learner: { userId: byTeacher.learner.id },
          state: 'OPEN',
          outcome: null,
          resolvedAt: null,
          resolvedBy: null,
        });
        expect(
          (await all('open')).find((i) => i.sessionId === free.id)!.creditCost,
        ).toBe(0);
      });

      it('never contains a reason, an email address or a note', async () => {
        const mine = [open1, open2, byTeacher, free, split, refunded, paid].map(
          (c) => c.id,
        );
        for (const state of ['open', 'resolved'] as const) {
          const items = await all(state);
          const json = JSON.stringify(items);
          // Other suites' students may use an email as display name, so the
          // "@" check looks at this run's rows; this run's emails nowhere.
          expect(
            JSON.stringify(items.filter((i) => mine.includes(i.sessionId))),
          ).not.toContain('@');
          expect(json).not.toContain(`@${DOMAIN}`);
          expect(json).not.toContain(`Reason-${run}`);
          for (const key of [
            '"email"',
            '"reason"',
            '"note"',
            '"privateNote"',
          ]) {
            expect(json).not.toContain(key);
          }
          expect(json).not.toContain('Both were late.');
          expect(json).not.toContain('Checked the chat history.');
        }
      });

      it('pages through the list', async () => {
        const first = (await get(admin, '?page=1&pageSize=1').expect(200)).body;
        const second = (await get(admin, '?page=2&pageSize=1').expect(200))
          .body;
        expect(first).toMatchObject({ page: 1, pageSize: 1 });
        expect(first.totalPages).toBe(first.total);
        expect(first.items).toHaveLength(1);
        expect(second.items[0].sessionId).not.toBe(first.items[0].sessionId);
      });

      it('refuses invalid queries', async () => {
        for (const query of [
          '?state=closed',
          '?page=0',
          '?pageSize=51',
          '?pageSize=abc',
          '?reason=x',
        ]) {
          const { body } = await get(admin, query).expect(400);
          expect(JSON.stringify(body)).not.toContain(`@${DOMAIN}`);
        }
      });
    });

    describe('detail', () => {
      it('shows an open dispute with the reason, emails, balances and credits', async () => {
        const { body } = await get(admin, `/${open1.id}`).expect(200);
        expect(body).toMatchObject({
          sessionId: open1.id,
          status: 'SCHEDULED',
          state: 'OPEN',
          timezone: 'Asia/Dhaka',
          creditCost: 1,
          heldNow: 1,
          reportedBy: 'LEARNER',
          reason: open1.reason,
          teacher: {
            userId: open1.teacher.id,
            email: expect.stringContaining(`@${DOMAIN}`),
            balance: { available: 10, held: 0 },
          },
          learner: {
            userId: open1.learner.id,
            email: expect.stringContaining(`@${DOMAIN}`),
            balance: { available: 9, held: 1 },
          },
          timeline: { learnerConfirmedAt: null, teacherConfirmedAt: null },
          resolution: null,
        });
        expect(body.credits).toEqual([
          expect.objectContaining({
            type: 'RESERVATION',
            participant: 'LEARNER',
            availableChange: -1,
            heldChange: 1,
          }),
        ]);
        expect(body.timeline.bookedAt).toEqual(expect.any(String));
      });

      it('shows a decision with its payout and the private note', async () => {
        const { body } = await get(admin, `/${split.id}`).expect(200);
        expect(body).toMatchObject({
          status: 'COMPLETED',
          state: 'RESOLVED',
          heldNow: 0,
          teacher: { balance: { available: 10.5, held: 0 } },
          learner: { balance: { available: 9.5, held: 0 } },
          resolution: {
            outcome: 'SPLIT',
            note: 'Both were late.',
            privateNote: 'Checked the chat history.',
            resolvedBy: { userId: admin.id },
          },
        });
        expect(body.credits.map((c: Json) => [c.type, c.participant])).toEqual([
          ['RESERVATION', 'LEARNER'],
          ['REFUND', 'LEARNER'],
          ['SETTLEMENT', 'LEARNER'],
          ['TRANSFER', 'TEACHER'],
        ]);
      });

      it('shows a refund as cancelled, and no private note when none was written', async () => {
        const { body } = await get(admin, `/${refunded.id}`).expect(200);
        expect(body).toMatchObject({
          status: 'CANCELLED',
          heldNow: 0,
          learner: { balance: { available: 10, held: 0 } },
          resolution: { outcome: 'LEARNER_REFUNDED', privateNote: null },
        });
      });

      it('shows a free disputed session without credit rows', async () => {
        const { body } = await get(admin, `/${free.id}`).expect(200);
        expect(body).toMatchObject({ creditCost: 0, heldNow: 0, credits: [] });
      });

      it('shows the server settlement preview for an open paid dispute', async () => {
        const { body } = await get(admin, `/${open1.id}`).expect(200);
        expect(body.settlementPreview).toEqual({
          held: 1,
          LEARNER_REFUNDED: { toLearner: 1, toTeacher: 0 },
          SPLIT: { toLearner: 0.5, toTeacher: 0.5 },
          TEACHER_PAID: { toLearner: 0, toTeacher: 1 },
        });
        expect(body.settlementPreview.held).toBe(body.heldNow);
      });

      it('a free dispute: zeros and no half/half; a decided one: no preview', async () => {
        const { body } = await get(admin, `/${free.id}`).expect(200);
        expect(body.settlementPreview).toEqual({
          held: 0,
          LEARNER_REFUNDED: { toLearner: 0, toTeacher: 0 },
          SPLIT: null,
          TEACHER_PAID: { toLearner: 0, toTeacher: 0 },
        });
        for (const c of [split, refunded, paid]) {
          const decided = await get(admin, `/${c.id}`).expect(200);
          expect(decided.body.settlementPreview).toBeNull();
        }
      });

      it('the preview never reaches students: not in their session views', async () => {
        for (const who of [open1.learner, open1.teacher]) {
          const one = await api()
            .get(`/api/v1/sessions/${open1.id}`)
            .set('Authorization', `Bearer ${who.token}`)
            .expect(200);
          const list = await api()
            .get('/api/v1/sessions')
            .set('Authorization', `Bearer ${who.token}`)
            .expect(200);
          for (const json of [
            JSON.stringify(one.body),
            JSON.stringify(list.body),
          ]) {
            expect(json).not.toContain('settlementPreview');
            expect(json).not.toContain('LEARNER_REFUNDED');
            expect(json).not.toContain('TEACHER_PAID');
          }
          // And the admin detail itself stays closed to them.
          await get(who, `/${open1.id}`).expect(403);
        }
      });

      it('gives the same answer for an unknown session and one without a dispute', async () => {
        const unknown = await get(admin, `/${randomUUID()}`).expect(404);
        const notDisputed = await get(admin, `/${undisputed}`).expect(404);
        expect(unknown.body.code).toBe('DISPUTE_NOT_FOUND');
        expect(notDisputed.body.code).toBe('DISPUTE_NOT_FOUND');
        expect(notDisputed.body.message).toBe(unknown.body.message);
        expect((await get(admin, '/not-a-uuid').expect(400)).body.code).toBe(
          'INVALID_ID',
        );
      });
    });

    it('changes nothing: sessions, credits, audit log and notifications', async () => {
      const before = await fingerprint();
      await all('open');
      await all('resolved');
      for (const c of [open1, open2, byTeacher, split, refunded, free]) {
        // Twice: reading the settlement preview again changes nothing either.
        await get(admin, `/${c.id}`).expect(200);
        await get(admin, `/${c.id}`).expect(200);
      }
      expect(await fingerprint()).toEqual(before);
    });

    describe('resolve (12.4C)', () => {
      const NOTE = 'The SkillSphere team reviewed the session.';
      const PRIVATE = `Private-${run}: checked the chat history`;

      /** The session, its credit rows and audit entries, balances, notifications. */
      async function state(c: Case) {
        const [session] = await prisma.$queryRaw<Json[]>`
          SELECT status::text AS status, dispute_outcome::text AS outcome,
                 dispute_resolved_at AS "resolvedAt",
                 dispute_resolved_by_id AS "resolvedById",
                 dispute_resolution_note AS note,
                 cancelled_at AS "cancelledAt", cancelled_by_id AS "cancelledById",
                 completed_at AS "completedAt", completed_by_id AS "completedById",
                 updated_at AS "updatedAt"
            FROM learning_sessions WHERE id = ${c.id}::uuid`;
        const credits = await prisma.$queryRaw<Json[]>`
          SELECT CASE WHEN user_id = ${c.learner.id}::uuid THEN 'LEARNER' ELSE 'TEACHER' END AS who,
                 type::text AS type, available_change::float8 AS available,
                 held_change::float8 AS held, idempotency_key AS key
            FROM credit_transactions WHERE session_id = ${c.id}::uuid
           ORDER BY created_at, id`;
        const audit = await prisma.$queryRaw<Json[]>`
          SELECT admin_id AS "adminId", action::text AS action, details
            FROM admin_audit_log WHERE target_id = ${c.id}::uuid`;
        const balance = async (userId: string) =>
          (
            await prisma.$queryRaw<Json[]>`
              SELECT COALESCE(SUM(available_change), 0)::float8 AS available,
                     COALESCE(SUM(held_change), 0)::float8 AS held
                FROM credit_transactions WHERE user_id = ${userId}::uuid`
          )[0];
        const notifications = await prisma.notification.count({
          where: { userId: { in: [c.learner.id, c.teacher.id] } },
        });
        return {
          session,
          credits,
          audit,
          learner: await balance(c.learner.id),
          teacher: await balance(c.teacher.id),
          notifications,
        };
      }

      const view = async (who: Account, id: string) =>
        (
          await api()
            .get(`/api/v1/sessions/${id}`)
            .set('Authorization', `Bearer ${who.token}`)
            .expect(200)
        ).body as Json;

      /**
       * What a decision paid out, from the ledger rows it wrote; checked
       * against the audit entry, so all three always agree.
       */
      const paidOut = (s: Awaited<ReturnType<typeof state>>) => {
        const sum = (type: string) =>
          s.credits
            .filter(
              (r) => r.type === type && String(r.key).startsWith('resolve:'),
            )
            .reduce((total, r) => total + Number(r.available), 0);
        const paid = { toLearner: sum('REFUND'), toTeacher: sum('TRANSFER') };
        expect(s.audit).toHaveLength(1);
        expect({
          toLearner: s.audit[0].details.toLearner,
          toTeacher: s.audit[0].details.toTeacher,
        }).toEqual(paid);
        return paid;
      };

      it('refuses signed-out callers, students, the participants and suspended admins', async () => {
        const c = await disputed();
        const body = { outcome: 'SPLIT', note: NOTE };
        const before = await state(c);
        await resolve(null, c.id, body).expect(401);
        for (const who of [await account('STUDENT'), c.learner, c.teacher]) {
          const { body: refused } = await resolve(who, c.id, body).expect(403);
          expect(refused.code).toBe('ROLE_NOT_ALLOWED');
        }
        const suspended = await account('ADMIN');
        await prisma.user.update({
          where: { id: suspended.id },
          data: { status: 'SUSPENDED' },
        });
        await resolve(suspended, c.id, body).expect(401);
        const demoted = await account('ADMIN');
        await prisma.user.update({
          where: { id: demoted.id },
          data: { role: 'STUDENT' },
        });
        await resolve(demoted, c.id, body).expect(403);
        expect(await state(c)).toEqual(before);
      });

      it.each([
        [
          'LEARNER_REFUNDED',
          'CANCELLED',
          [['LEARNER', 'REFUND', 1, -1, 'refund']],
        ],
        [
          'SPLIT',
          'COMPLETED',
          [
            ['LEARNER', 'REFUND', 0.5, -0.5, 'refund'],
            ['LEARNER', 'SETTLEMENT', 0, -0.5, 'settlement'],
            ['TEACHER', 'TRANSFER', 0.5, 0, 'transfer'],
          ],
        ],
        [
          'TEACHER_PAID',
          'COMPLETED',
          [
            ['LEARNER', 'SETTLEMENT', 0, -1, 'settlement'],
            ['TEACHER', 'TRANSFER', 1, 0, 'transfer'],
          ],
        ],
      ] as const)(
        '%s: exact ledger, status %s, audit entry and student view',
        async (outcome, status, rows) => {
          const c = await disputed();
          const before = await state(c);
          const toTeacher = SHARE[outcome];
          const toLearner = 1 - toTeacher;
          const { body: previewed } = await get(admin, `/${c.id}`).expect(200);
          expect(previewed.settlementPreview[outcome]).toEqual({
            toLearner,
            toTeacher,
          });
          // Reading the preview wrote nothing.
          expect(await state(c)).toEqual(before);

          const { body } = await resolve(admin, c.id, {
            outcome,
            note: `  ${NOTE}  `,
            privateNote: PRIVATE,
          }).expect(200);
          expect(body).toMatchObject({
            sessionId: c.id,
            status,
            state: 'RESOLVED',
            heldNow: 0,
            resolution: {
              outcome,
              note: NOTE,
              privateNote: PRIVATE,
              resolvedBy: { userId: admin.id },
            },
          });

          const after = await state(c);
          // The reservation, then exactly the approved rows of this decision.
          expect(after.credits).toEqual([
            {
              who: 'LEARNER',
              type: 'RESERVATION',
              available: -1,
              held: 1,
              key: expect.any(String),
            },
            ...rows.map(([who, type, available, held, key]) => ({
              who,
              type,
              available,
              held,
              key: `resolve:${c.id}:${key}`,
            })),
          ]);
          expect(after.learner).toEqual({ available: 9 + toLearner, held: 0 });
          expect(after.teacher).toEqual({ available: 10 + toTeacher, held: 0 });

          const refund = outcome === 'LEARNER_REFUNDED';
          expect(after.session).toMatchObject({
            status,
            outcome,
            note: NOTE,
            resolvedById: admin.id,
            cancelledById: null,
            completedById: null,
          });
          const ended = refund ? 'cancelledAt' : 'completedAt';
          expect(after.session[ended]).toEqual(after.session.resolvedAt);
          expect(
            after.session[refund ? 'completedAt' : 'cancelledAt'],
          ).toBeNull();
          expect(after.session.updatedAt).not.toEqual(before.session.updatedAt);
          expect(after.audit).toEqual([
            {
              adminId: admin.id,
              action: 'DISPUTE_RESOLVED',
              details: {
                outcome,
                toLearner,
                toTeacher,
                note: NOTE,
                [AUDIT_PRIVATE_NOTE_KEY]: PRIVATE,
              },
            },
          ]);
          // One notification each (12.4D); its content is checked below.
          expect(after.notifications).toBe(before.notifications + 2);
          // The preview shown before = what was paid (rows and audit entry).
          expect(paidOut(after)).toEqual(previewed.settlementPreview[outcome]);
          expect(body.settlementPreview).toBeNull();

          for (const who of [c.learner, c.teacher]) {
            const seen = await view(who, c.id);
            expect(seen).toMatchObject({
              status,
              settlement: { toLearner, toTeacher },
              canReview: !refund,
              canComplete: false,
              canReportProblem: false,
            });
            const json = JSON.stringify(seen);
            expect(json).not.toContain(admin.id);
            expect(json).not.toContain(PRIVATE);
            expect(json).not.toContain('resolvedBy');
            expect(json).not.toContain('settlementPreview');
          }
          // Decision C: reviews after COMPLETED only.
          const review = await api()
            .post(`/api/v1/sessions/${c.id}/review`)
            .set('Authorization', `Bearer ${c.learner.token}`)
            .send({ rating: 4 });
          expect(review.status).toBe(refund ? 409 : 201);
        },
      );

      it('a free session: half/half refused, the other decisions move no credits', async () => {
        const paidFree = await disputed('learner', true);
        const before = await state(paidFree);
        const { body: previewed } = await get(admin, `/${paidFree.id}`).expect(
          200,
        );
        expect(previewed.settlementPreview.SPLIT).toBeNull();
        const { body } = await resolve(admin, paidFree.id, {
          outcome: 'SPLIT',
          note: NOTE,
        }).expect(400);
        expect(body.code).toBe('OUTCOME_NOT_ALLOWED');
        expect(await state(paidFree)).toEqual(before);

        await resolve(admin, paidFree.id, {
          outcome: 'TEACHER_PAID',
          note: NOTE,
        }).expect(200);
        const refundedFree = await disputed('teacher', true);
        await resolve(admin, refundedFree.id, {
          outcome: 'LEARNER_REFUNDED',
          note: NOTE,
        }).expect(200);

        for (const [c, status] of [
          [paidFree, 'COMPLETED'],
          [refundedFree, 'CANCELLED'],
        ] as const) {
          const after = await state(c);
          expect(after).toMatchObject({
            session: { status },
            credits: [],
            learner: { available: 10, held: 0 },
            teacher: { available: 10, held: 0 },
          });
          expect(after.audit).toHaveLength(1);
          expect(after.audit[0].details).toMatchObject({
            toLearner: 0,
            toTeacher: 0,
          });
          expect(paidOut(after)).toEqual({ toLearner: 0, toTeacher: 0 });
          expect(paidOut(after)).toEqual(
            previewed.settlementPreview[
              status === 'CANCELLED' ? 'LEARNER_REFUNDED' : 'TEACHER_PAID'
            ],
          );
          expect((await view(c.learner, c.id)).settlement).toBeNull();
        }
      });

      it('refuses invalid requests and changes nothing', async () => {
        const c = await disputed();
        const before = await state(c);
        const other = await account('ADMIN');
        for (const body of [
          {},
          { outcome: 'SPLIT' },
          { outcome: 'SPLIT', note: ' \n\t ' },
          { outcome: 'SPLIT', note: 'x'.repeat(1001) },
          { outcome: 'SPLIT', note: '✔️'.repeat(501) },
          { outcome: 'SPLIT', note: NOTE, privateNote: 'x'.repeat(2001) },
          { outcome: 'HALF', note: NOTE },
          { outcome: 'SPLIT', note: NOTE, adminId: other.id },
          { outcome: 'SPLIT', note: NOTE, resolvedById: other.id },
          { outcome: 'SPLIT', note: NOTE, toTeacher: 1 },
        ]) {
          const { body: refused } = await resolve(admin, c.id, body).expect(
            400,
          );
          expect(JSON.stringify(refused)).not.toContain(c.reason);
        }
        const ok = { outcome: 'SPLIT', note: NOTE };
        const badId = await resolve(admin, 'not-a-uuid', ok).expect(400);
        expect(badId.body.code).toBe('INVALID_ID');
        const unknown = await resolve(admin, randomUUID(), ok).expect(404);
        const undisputedNow = await book(
          await account('STUDENT'),
          await account('STUDENT'),
        );
        const notDisputed = await resolve(admin, undisputedNow, ok).expect(404);
        expect(unknown.body.code).toBe('DISPUTE_NOT_FOUND');
        expect(notDisputed.body).toMatchObject({
          code: 'DISPUTE_NOT_FOUND',
          message: unknown.body.message,
        });
        expect(
          await prisma.learningSession.findUnique({
            where: { id: undisputedNow },
            select: { status: true },
          }),
        ).toEqual({ status: 'SCHEDULED' });
        expect(await state(c)).toEqual(before);
      });

      it('a repeated request is refused and pays nothing twice (decision K)', async () => {
        const c = await disputed();
        const other = await account('ADMIN');
        await resolve(admin, c.id, {
          outcome: 'TEACHER_PAID',
          note: NOTE,
        }).expect(200);
        const after = await state(c);
        for (const who of [admin, other]) {
          for (const body of [
            { outcome: 'TEACHER_PAID', note: NOTE },
            { outcome: 'LEARNER_REFUNDED', note: 'A different decision.' },
          ]) {
            const { body: refused } = await resolve(who, c.id, body).expect(
              409,
            );
            expect(refused.code).toBe('DISPUTE_ALREADY_RESOLVED');
          }
        }
        expect(await state(c)).toEqual(after);
      });

      it('simultaneous decisions by two administrators: exactly one is saved', async () => {
        const c = await disputed();
        const other = await account('ADMIN');
        const before = await state(c);
        const { body: previewed } = await get(admin, `/${c.id}`).expect(200);
        const outcomes = [
          'LEARNER_REFUNDED',
          'SPLIT',
          'TEACHER_PAID',
          'SPLIT',
          'LEARNER_REFUNDED',
          'TEACHER_PAID',
        ] as const;
        const answers = await Promise.all(
          outcomes.map((outcome, i) =>
            resolve(i % 2 ? other : admin, c.id, {
              outcome,
              note: `${NOTE} #${i}`,
            }),
          ),
        );
        const saved = answers.filter((a) => a.status === 200);
        expect(saved).toHaveLength(1);
        expect(
          answers.filter((a) => a.status !== 200).map((a) => a.body.code),
        ).toEqual(Array(outcomes.length - 1).fill('DISPUTE_ALREADY_RESOLVED'));

        const outcome = saved[0].body.resolution.outcome as keyof typeof SHARE;
        const after = await state(c);
        expect(after.session.outcome).toBe(outcome);
        expect(after.audit).toHaveLength(1);
        // One decision, so one notification per student.
        expect(after.notifications).toBe(before.notifications + 2);
        expect(after.audit[0].details.note).toBe(saved[0].body.resolution.note);
        expect(
          after.credits.filter((r) => String(r.key).startsWith('resolve:')),
        ).toHaveLength(
          { LEARNER_REFUNDED: 1, SPLIT: 3, TEACHER_PAID: 2 }[outcome],
        );
        expect(after.learner).toEqual({
          available: 10 - SHARE[outcome],
          held: 0,
        });
        expect(after.teacher).toEqual({
          available: 10 + SHARE[outcome],
          held: 0,
        });
        // The one decision saved paid exactly its preview, once.
        expect(paidOut(after)).toEqual(previewed.settlementPreview[outcome]);
      });

      it.each([
        [180, 3, { toLearner: 1.5, toTeacher: 1.5 }],
        [15, 0.25, { toLearner: 0.125, toTeacher: 0.125 }],
        [45, 0.75, { toLearner: 0.375, toTeacher: 0.375 }],
      ] as const)(
        '%s minutes (%s credits held): the preview is paid out exactly, nothing rounded',
        async (minutes, held, half) => {
          for (const outcome of Object.keys(SHARE) as (keyof typeof SHARE)[]) {
            const c = await disputed('learner', false, minutes);
            const before = await state(c);
            const { body } = await get(admin, `/${c.id}`).expect(200);
            expect(body).toMatchObject({ creditCost: held, heldNow: held });
            expect(body.settlementPreview).toEqual({
              held,
              LEARNER_REFUNDED: { toLearner: held, toTeacher: 0 },
              SPLIT: half,
              TEACHER_PAID: { toLearner: 0, toTeacher: held },
            });
            expect(await state(c)).toEqual(before);
            await resolve(admin, c.id, { outcome, note: NOTE }).expect(200);
            const after = await state(c);
            expect(paidOut(after)).toEqual(body.settlementPreview[outcome]);
            expect(after.learner).toEqual({
              available: 10 - held + body.settlementPreview[outcome].toLearner,
              held: 0,
            });
            expect(after.teacher).toEqual({
              available: 10 + body.settlementPreview[outcome].toTeacher,
              held: 0,
            });
            // What the students see is the same amount.
            expect((await view(c.learner, c.id)).settlement).toEqual(
              body.settlementPreview[outcome],
            );
          }
        },
      );

      it('nothing else can change the held credits of an open dispute, so the preview stays valid', async () => {
        const c = await disputed();
        const before = await state(c);
        const { body: first } = await get(admin, `/${c.id}`).expect(200);
        const time = {
          startsAt: at(72),
          durationMinutes: 120,
          timezone: 'Asia/Dhaka',
        };
        for (const who of [c.learner, c.teacher]) {
          for (const [path, body] of [
            ['reschedule', time],
            ['reschedule/accept', {}],
            ['reschedule/decline', {}],
            ['reschedule/withdraw', {}],
            ['cancel', {}],
            ['complete', {}],
            ['dispute', { reason: 'Again.' }],
          ] as const) {
            const answer = await patch(who, `/sessions/${c.id}/${path}`, body);
            expect(answer.status, path).toBeGreaterThanOrEqual(400);
            expect(answer.status, path).toBeLessThan(500);
          }
        }
        // Automatic completion, a day after the end, skips it too.
        await app
          .get(SessionsService)
          .completeDue(new Date(Date.now() + 25 * HOUR));
        expect(await state(c)).toEqual(before);
        const { body: again } = await get(admin, `/${c.id}`).expect(200);
        expect(again.settlementPreview).toEqual(first.settlementPreview);
        expect(again.heldNow).toBe(1);
      });

      it('a failure in the middle undoes everything (decision, payout, audit)', async () => {
        const c = await disputed();
        const fn = `e2e_fail_${run}`;
        // Test-only triggers on the temporary database, removed again below.
        const inject = async (table: string, when: string, errcode: string) => {
          await prisma.$executeRawUnsafe(`
            CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $f$
            BEGIN
              IF ${when} THEN
                RAISE EXCEPTION 'injected failure' USING ERRCODE = '${errcode}';
              END IF;
              RETURN NEW;
            END $f$`);
          await prisma.$executeRawUnsafe(
            `CREATE TRIGGER ${fn} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
          );
        };
        const remove = async () => {
          for (const table of ['credit_transactions', 'admin_audit_log']) {
            await prisma.$executeRawUnsafe(
              `DROP TRIGGER IF EXISTS ${fn} ON ${table}`,
            );
          }
          await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${fn}()`);
        };
        const body = {
          outcome: 'TEACHER_PAID',
          note: NOTE,
          privateNote: PRIVATE,
        };
        const before = await state(c);
        try {
          // After the decision and the learner's row, at the teacher's payout.
          await inject(
            'credit_transactions',
            `NEW.idempotency_key = 'resolve:${c.id}:transfer'`,
            'P0001',
          );
          const crashed = await resolve(admin, c.id, body).expect(500);
          expect(JSON.stringify(crashed.body)).not.toContain(NOTE);
          expect(await state(c)).toEqual(before);
          await remove();

          // At the audit entry, after the whole payout: a database rule.
          await inject(
            'admin_audit_log',
            `NEW.target_id = '${c.id}'::uuid`,
            '23514',
          );
          const refused = await resolve(admin, c.id, body).expect(409);
          expect(refused.body.code).toBe('RESOLUTION_REFUSED');
          expect(JSON.stringify(refused.body)).not.toContain(NOTE);
          expect(JSON.stringify(refused.body)).not.toContain(PRIVATE);
          expect(await state(c)).toEqual(before);
        } finally {
          await remove();
        }
        // Still open, and the same decision works now.
        expect(ids(await all('open'), [c.id])).toEqual([c.id]);
        await resolve(admin, c.id, body).expect(200);
        expect((await state(c)).credits).toHaveLength(3);
      });

      it('the database refuses changing a saved decision or its audit entry (decision F)', async () => {
        const c = await disputed();
        await resolve(admin, c.id, { outcome: 'SPLIT', note: NOTE }).expect(
          200,
        );
        const after = await state(c);
        await expect(
          prisma.$executeRaw`UPDATE learning_sessions SET dispute_outcome = 'TEACHER_PAID' WHERE id = ${c.id}::uuid`,
        ).rejects.toThrow();
        await expect(
          prisma.$executeRaw`UPDATE admin_audit_log SET details = '{}' WHERE target_id = ${c.id}::uuid`,
        ).rejects.toThrow();
        await expect(
          prisma.$executeRaw`DELETE FROM admin_audit_log WHERE target_id = ${c.id}::uuid`,
        ).rejects.toThrow();
        expect(await state(c)).toEqual(after);
      });
    });

    describe('notifications and live updates (12.4D)', () => {
      const NOTE = 'Both joined, but the learner left early.';
      const PRIVATE = `Private-${run}: the chat shows an argument`;

      // Close this test's connections (at most 5 per user are allowed).
      afterEach(() => {
        for (const socket of sockets.splice(0)) socket.disconnect();
      });

      /** An open app: a real Socket.IO connection that records every event. */
      async function connect(who: Account) {
        const { port } = (
          app.getHttpServer() as unknown as Server
        ).address() as AddressInfo;
        const socket = io(`http://127.0.0.1:${port}/chat`, {
          auth: { token: who.token },
          transports: ['websocket'],
          forceNew: true,
        });
        sockets.push(socket);
        const events: [string, Json][] = [];
        socket.onAny((event: string, payload: Json) =>
          events.push([event, payload]),
        );
        await new Promise((resolve) =>
          socket.once('connect', () => resolve(0)),
        );
        return events;
      }

      const notificationsOf = async (who: Account) =>
        (
          await api()
            .get('/api/v1/notifications?pageSize=50')
            .set('Authorization', `Bearer ${who.token}`)
            .expect(200)
        ).body.items as Json[];
      const about = (items: Json[], id: string, type?: string) =>
        items.filter(
          (n) => n.entityId === id && (type === undefined || n.type === type),
        );

      it('a reported problem: every active admin once, in-app, without the reason', async () => {
        const second = await account('ADMIN');
        const suspended = await account('ADMIN');
        await prisma.user.update({
          where: { id: suspended.id },
          data: { status: 'SUSPENDED' },
        });
        const live = await connect(admin);

        const c = await disputed('learner');
        for (const who of [admin, second]) {
          const mine = about(await notificationsOf(who), c.id);
          expect(mine).toEqual([
            expect.objectContaining({
              type: 'SESSION_DISPUTE',
              title: 'New dispute',
              body: expect.stringContaining('reported a problem with a'),
              isRead: false,
            }),
          ]);
          const json = JSON.stringify(mine);
          expect(json).not.toContain(c.reason);
          expect(json).not.toContain('@');
        }
        const pending = await prisma.notification.count({
          where: { userId: suspended.id, entityId: c.id },
        });
        expect(pending).toBe(0);
        // The other participant as before; the reporter gets nothing about
        // the dispute (only the earlier "Session booked").
        expect(
          about(await notificationsOf(c.teacher), c.id, 'SESSION_DISPUTE'),
        ).toEqual([
          expect.objectContaining({
            type: 'SESSION_DISPUTE',
            title: 'Problem reported',
          }),
        ]);
        expect(
          about(await notificationsOf(c.learner), c.id, 'SESSION_DISPUTE'),
        ).toEqual([]);

        // The open admin view hears about it, without private details.
        await vi.waitFor(() =>
          expect(live).toContainEqual([
            'disputes:changed',
            { sessionId: c.id },
          ]),
        );
        await vi.waitFor(() =>
          expect(
            live.filter(
              ([e, n]) => e === 'notification:new' && n.entityId === c.id,
            ),
          ).toHaveLength(1),
        );
        expect(JSON.stringify(live)).not.toContain(c.reason);

        // A repeated event changes nothing.
        const { body: session } = await api()
          .get(`/api/v1/sessions/${c.id}`)
          .set('Authorization', `Bearer ${c.learner.token}`)
          .expect(200);
        await app.get(NotificationEvents).sessionDisputed(session);
        expect(
          about(await notificationsOf(admin), c.id, 'SESSION_DISPUTE'),
        ).toHaveLength(1);
        expect(
          about(await notificationsOf(c.teacher), c.id, 'SESSION_DISPUTE'),
        ).toHaveLength(1);
      });

      it.each([
        [
          'LEARNER_REFUNDED',
          'the session is cancelled.',
          '',
          ' You got 1 credit back.',
        ],
        [
          'SPLIT',
          'the credits are split between you.',
          ' You received 0.5 credits.',
          ' You got 0.5 credits back.',
        ],
        [
          'TEACHER_PAID',
          'the session counts as completed.',
          ' You received 1 credit.',
          '',
        ],
      ] as const)(
        '%s: both students told once, live, with the public note only',
        async (outcome, decided, teacherCredits, learnerCredits) => {
          const c = await disputed();
          const live = {
            teacher: await connect(c.teacher),
            learner: await connect(c.learner),
            admin: await connect(admin),
          };
          await resolve(admin, c.id, {
            outcome,
            note: NOTE,
            privateNote: PRIVATE,
          }).expect(200);

          for (const [who, account, credits] of [
            ['teacher', c.teacher, teacherCredits],
            ['learner', c.learner, learnerCredits],
          ] as const) {
            const body = `The SkillSphere team reviewed the problem with your ${skillName} session: ${decided}${credits} Note: ${NOTE}`;
            const mine = about(
              await notificationsOf(account),
              c.id,
              'SESSION_DISPUTE_RESOLVED',
            );
            expect(mine).toEqual([
              expect.objectContaining({ title: 'Problem reviewed', body }),
            ]);
            // The open app: refreshed, and the same notification arrives live.
            await vi.waitFor(() =>
              expect(live[who]).toContainEqual(['bookings:changed', {}]),
            );
            await vi.waitFor(() =>
              expect(live[who]).toContainEqual([
                'notification:new',
                expect.objectContaining({
                  type: 'SESSION_DISPUTE_RESOLVED',
                  body,
                }),
              ]),
            );
            // The session screen shows the decision, never who made it.
            const { body: seen } = await api()
              .get(`/api/v1/sessions/${c.id}`)
              .set('Authorization', `Bearer ${account.token}`)
              .expect(200);
            expect(seen.dispute.decision).toEqual({
              outcome,
              decidedAt: expect.any(String),
              note: NOTE,
            });
            for (const json of [
              JSON.stringify(mine),
              JSON.stringify(live[who]),
              JSON.stringify(seen),
            ]) {
              expect(json).not.toContain(PRIVATE);
              expect(json).not.toContain(admin.id);
              expect(json).not.toContain('ADMIN');
              expect(json).not.toContain(`@${DOMAIN}`);
            }
          }
          // The admin's open dispute views refresh; admins get no copy.
          await vi.waitFor(() =>
            expect(live.admin).toContainEqual([
              'disputes:changed',
              { sessionId: c.id },
            ]),
          );
          expect(
            about(
              await notificationsOf(admin),
              c.id,
              'SESSION_DISPUTE_RESOLVED',
            ),
          ).toEqual([]);
          expect(JSON.stringify(live.admin)).not.toContain(PRIVATE);
        },
      );

      it('a free session uses plain words and mentions no credits', async () => {
        const c = await disputed('learner', true);
        await resolve(admin, c.id, {
          outcome: 'TEACHER_PAID',
          note: NOTE,
        }).expect(200);
        for (const who of [c.teacher, c.learner]) {
          const [n] = about(
            await notificationsOf(who),
            c.id,
            'SESSION_DISPUTE_RESOLVED',
          );
          expect(n.body).toContain('the session counts as completed. Note:');
          expect(n.body).not.toContain('credit');
        }
      });

      it('no duplicates: a repeated request, a retried event, a refused decision', async () => {
        const c = await disputed();
        await resolve(admin, c.id, { outcome: 'SPLIT', note: NOTE }).expect(
          200,
        );
        await resolve(admin, c.id, { outcome: 'SPLIT', note: NOTE }).expect(
          409,
        );
        // The same event delivered again (e.g. a retry) is stored once.
        await app.get(NotificationEvents).disputeResolved({
          sessionId: c.id,
          skillName,
          teacherId: c.teacher.id,
          learnerId: c.learner.id,
          outcome: 'SPLIT',
          note: NOTE,
          toLearner: 0.5,
          toTeacher: 0.5,
        });
        for (const who of [c.teacher, c.learner]) {
          expect(
            about(await notificationsOf(who), c.id, 'SESSION_DISPUTE_RESOLVED'),
          ).toHaveLength(1);
        }
        // A refused decision tells nobody.
        const free = await disputed('learner', true);
        await resolve(admin, free.id, { outcome: 'SPLIT', note: NOTE }).expect(
          400,
        );
        for (const who of [free.teacher, free.learner]) {
          expect(
            about(
              await notificationsOf(who),
              free.id,
              'SESSION_DISPUTE_RESOLVED',
            ),
          ).toEqual([]);
        }
      });

      it('never logs a private note, a reason or an email address', () => {
        const all = log.join('\n');
        expect(all).not.toContain(PRIVATE);
        expect(all).not.toContain(`Private-${run}`);
        expect(all).not.toContain(`Reason-${run}`);
        expect(all).not.toContain(`@${DOMAIN}`);
      });
    });
  });
});
