import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication, LoggerService } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import type { Env } from '../src/config/env.validation.js';
import { RESOLUTION_LAUNCHED } from '../src/modules/admin/disputes/resolution-launch.js';
import { DisputeNotificationCatchUp } from '../src/modules/notifications/dispute-notification-catch-up.js';
import { NotificationEvents } from '../src/modules/notifications/notification-events.js';
import { NotificationQueues } from '../src/modules/notifications/notification-queues.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { PushSender } from '../src/modules/notifications/push-sender.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  prepareTestDatabase,
  TEST_DATABASE_NAME,
} from './support/test-database.js';

/**
 * Lost dispute notifications (Phase 12.4E, option A), end-to-end with REAL
 * restarts of the application on the isolated test database.
 *
 * A "crash" is an application whose dispute notifications are switched off
 * (so a dispute or decision is committed and nobody is told) and which is then
 * closed. New applications start, as after a restart, and must send exactly
 * the lost notifications: once, to the right people, with the approved texts,
 * without paying anything again. Redis (for pushes) runs like in
 * notifications.e2e-spec.ts; one application runs without it.
 *
 * Isolation: unique emails, university and skill per run. Credit rows, audit
 * entries and notifications are permanent by design, so the rows stay.
 */

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const DOMAIN = `e2e-catchup-${run}.example`;
const skillName = `E2E Catch-up ${run}`;
const HOUR = 3_600_000;
const NOTE = 'Both joined, but the learner left early.';
const PRIVATE = `Private-${run}: the chat shows an argument`;

type Json = Record<string, any>;

interface Account {
  id: string;
  token: string;
  name: string;
}

interface Running {
  app: INestApplication<App>;
  prisma: PrismaService;
  events: NotificationEvents;
  catchUp: DisputeNotificationCatchUp;
  notifications: NotificationsService;
  queues: NotificationQueues;
}

function at(hours: number): string {
  const d = new Date(Date.now() + hours * HOUR);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

describe.runIf(RESOLUTION_LAUNCHED)(
  'Lost dispute notifications are sent after a restart (e2e, test database)',
  () => {
    const savedEnv = { ...process.env };
    const log: string[] = [];
    const sockets: Socket[] = [];
    const running: Running[] = [];
    const push = { enabled: true, send: vi.fn() };
    let testUrl = '';
    let db: PrismaService;
    let passwordHash = '';
    let universityId = '';
    let skillId = '';
    let counter = 0;
    let admin: Account;
    let suspendedAdmin = '';
    let unverifiedAdmin = '';

    /** An application, as a fresh process would start it. */
    async function start({ redis = true } = {}): Promise<Running> {
      const { AppModule } = await import('../src/app.module.js');
      const { configureApp } = await import('../src/app.setup.js');
      let builder = Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PushSender)
        .useValue(push);
      if (!redis) {
        // This process has no Redis: no push or reminder jobs (REDIS_URL empty).
        builder = builder.overrideProvider(NotificationQueues).useFactory({
          factory: () =>
            new NotificationQueues({
              get: (key: string) =>
                key === 'DATABASE_URL'
                  ? testUrl
                  : key === 'REDIS_URL'
                    ? ''
                    : undefined,
            } as unknown as ConfigService<Env, true>),
        });
      }
      const moduleRef = await builder.compile();
      const keep = (...parts: unknown[]) => {
        log.push(parts.map(String).join(' '));
      };
      const logger: LoggerService = { log: keep, warn: keep, error: keep };
      const app = moduleRef.createNestApplication<INestApplication<App>>({
        logger,
      });
      configureApp(app);
      await app.listen(0, '127.0.0.1');
      const r: Running = {
        app,
        prisma: app.get(PrismaService),
        events: app.get(NotificationEvents),
        catchUp: app.get(DisputeNotificationCatchUp),
        notifications: app.get(NotificationsService),
        queues: app.get(NotificationQueues),
      };
      const [{ name }] = await r.prisma.$queryRaw<
        { name: string }[]
      >`SELECT current_database() AS name`;
      if (name !== TEST_DATABASE_NAME)
        throw new Error(`connected to ${name}, not the test database`);
      running.push(r);
      return r;
    }

    /** Closes an application (the "crash"); its memory is gone. */
    async function stop(r: Running) {
      running.splice(running.indexOf(r), 1);
      await r.app.close();
    }

    /** Waits until the startup check of an application has finished. */
    const settled = (r: Running) => r.catchUp.tick();

    const api = (r: Running) => request(r.app.getHttpServer());
    const call = (
      r: Running,
      who: Account,
      method: 'get' | 'post' | 'patch' | 'delete',
      path: string,
      body?: Json,
    ) => {
      const req = api(r)[method](`/api/v1${path}`);
      if (body) req.send(body);
      return req.set('Authorization', `Bearer ${who.token}`);
    };

    async function account(
      r: Running,
      role: 'STUDENT' | 'ADMIN',
    ): Promise<Account> {
      const n = ++counter;
      const email = `${role.toLowerCase()}${n}@${DOMAIN}`;
      const name = `${role} ${n} ${run}`;
      const { id } = await db.user.create({
        data: {
          email,
          passwordHash,
          role,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          universityId,
          profile: { create: { fullName: name, displayName: name } },
          ...(role === 'STUDENT'
            ? {
                skills: {
                  create: { skillId, type: 'TEACH', level: 'ADVANCED' },
                },
              }
            : {}),
        },
      });
      const { body } = await api(r)
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200);
      return { id, token: body.accessToken, name };
    }

    interface Case {
      id: string;
      teacher: Account;
      learner: Account;
      reason: string;
    }

    /** A booked session that started 2 hours ago (free = before the launch). */
    async function past(r: Running, free = false) {
      const [learner, teacher] = [
        await account(r, 'STUDENT'),
        await account(r, 'STUDENT'),
      ];
      const { body: asked } = await call(
        r,
        learner,
        'post',
        '/learning-requests',
        {
          recipientId: teacher.id,
          skillId,
          startsAt: at(48),
          durationMinutes: 60,
          timezone: 'Asia/Dhaka',
        },
      ).expect(201);
      if (free) {
        await db.$transaction([
          db.$executeRaw`ALTER TABLE learning_requests DISABLE TRIGGER learning_requests_launch_boundary`,
          db.$executeRaw`UPDATE learning_requests SET uses_credits = false WHERE id = ${asked.id}::uuid`,
          db.$executeRaw`ALTER TABLE learning_requests ENABLE TRIGGER learning_requests_launch_boundary`,
        ]);
      }
      const { body } = await call(
        r,
        teacher,
        'patch',
        `/learning-requests/${asked.id}/accept`,
      ).expect(200);
      const id = body.session.id as string;
      const start = Date.now() - 2 * HOUR;
      await db.learningSession.update({
        where: { id },
        data: { startsAt: new Date(start), endsAt: new Date(start + HOUR) },
      });
      return { id, learner, teacher };
    }

    /** The learner reports a problem. */
    async function report(r: Running, c: Omit<Case, 'reason'>): Promise<Case> {
      const reason = `Reason-${run}-${++counter}: nobody came`;
      await call(r, c.learner, 'patch', `/sessions/${c.id}/dispute`, {
        reason,
      }).expect(200);
      return { ...c, reason };
    }

    const decide = (r: Running, c: Case, outcome: string) =>
      call(r, admin, 'post', `/admin/disputes/${c.id}/resolve`, {
        outcome,
        note: NOTE,
        privateNote: PRIVATE,
      }).expect(200);

    /** Runs `action` while this application tells nobody (the lost part). */
    async function silently<T>(
      r: Running,
      method: 'disputeReported' | 'disputeResolved',
      action: () => Promise<T>,
    ): Promise<T> {
      const spy = vi.spyOn(r.events, method).mockResolvedValue(undefined);
      try {
        return await action();
      } finally {
        spy.mockRestore();
      }
    }

    /** The notifications of one kind about a session, straight from the table. */
    const notes = (userId: string, sessionId: string, key: string) =>
      db.notification.findMany({
        where: {
          userId,
          entityId: sessionId,
          dedupeKey: `${key}:${sessionId}`,
        },
        orderBy: { createdAt: 'asc' },
      });

    const decisionBody = (decided: string, credits = '') =>
      `The SkillSphere team reviewed the problem with your ${skillName} session: ${decided}.${credits} Note: ${NOTE}`;

    /** What must never change: these sessions, their credits and audit entries. */
    const fingerprint = async (ids: string[]) =>
      (
        await db.$queryRaw<Json[]>`SELECT
          (SELECT md5(string_agg(s::text, ',' ORDER BY id)) FROM learning_sessions s
            WHERE id = ANY(${ids}::uuid[])) AS sessions,
          (SELECT md5(string_agg(t::text, ',' ORDER BY id)) FROM credit_transactions t
            WHERE session_id = ANY(${ids}::uuid[])) AS credits,
          (SELECT md5(string_agg(a::text, ',' ORDER BY id)) FROM admin_audit_log a
            WHERE target_id = ANY(${ids}::uuid[])) AS audit`
      )[0];

    /** An open app: a real Socket.IO connection recording every event. */
    async function connect(r: Running, who: Account) {
      const { port } = (
        r.app.getHttpServer() as unknown as Server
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
      await new Promise((resolve) => socket.once('connect', () => resolve(0)));
      return events;
    }

    // The "crashed" process and what it lost.
    let first: Running;
    let lostReport: Case;
    let lostSplit: Case;
    let lostFree: Case;
    let delivered: Case;
    let deletedByLearner: Case;
    let before: Json;
    let ids: string[];
    /** Proof that the lost notifications really were missing at the crash. */
    let missingAtCrash: number[] = [];

    beforeAll(async () => {
      ({ testUrl } = await prepareTestDatabase());
      Object.assign(process.env, {
        DATABASE_URL: testUrl,
        REDIS_URL: 'redis://127.0.0.1:6379',
        NOTIFICATION_CATCH_UP: 'true',
        MAIL_TRANSPORT: 'memory',
        THROTTLE_LIMIT: '100000',
        AUTH_THROTTLE_LIMIT: '100000',
        ACCOUNT_THROTTLE_LIMIT: '100000',
      });
      push.send.mockResolvedValue('sent');
      first = await start();
      db = first.prisma;
      await first.queues.push!.waitUntilReady(); // Fails here? Start Redis first.

      passwordHash = await hashPassword(PASSWORD);
      universityId = (
        await db.university.create({
          data: {
            name: skillName,
            slug: `e2e-catchup-${run}`,
            country: 'BD',
            domains: { create: { domain: DOMAIN } },
          },
        })
      ).id;
      skillId = (
        await db.skill.create({
          data: {
            name: skillName,
            slug: `e2e-catchup-${run}`,
            category: {
              create: { name: skillName, slug: `e2e-catchup-${run}` },
            },
          },
        })
      ).id;
      admin = await account(first, 'ADMIN');
      // Administrators who must never be told: suspended, and not verified.
      for (const [status, verified] of [
        ['SUSPENDED', true],
        ['PENDING_VERIFICATION', false],
      ] as const) {
        const n = ++counter;
        const { id } = await db.user.create({
          data: {
            email: `admin${n}@${DOMAIN}`,
            passwordHash,
            role: 'ADMIN',
            status,
            emailVerifiedAt: verified ? new Date() : null,
            universityId,
            profile: {
              create: {
                fullName: `Admin ${n}`,
                displayName: `ADMIN ${n} ${run}`,
              },
            },
          },
        });
        if (status === 'SUSPENDED') suspendedAdmin = id;
        else unverifiedAdmin = id;
      }

      // What the first process commits but never announces (then it "crashes").
      lostReport = await silently(first, 'disputeReported', async () =>
        report(first, await past(first)),
      );
      lostSplit = await report(first, await past(first));
      await silently(first, 'disputeResolved', () =>
        decide(first, lostSplit, 'SPLIT'),
      );
      lostFree = await report(first, await past(first, true));
      await silently(first, 'disputeResolved', () =>
        decide(first, lostFree, 'TEACHER_PAID'),
      );
      // Announced normally: nothing may be sent again.
      delivered = await report(first, await past(first));
      await decide(first, delivered, 'LEARNER_REFUNDED');
      deletedByLearner = await report(first, await past(first));
      await decide(first, deletedByLearner, 'TEACHER_PAID');
      const [mine] = await notes(
        deletedByLearner.learner.id,
        deletedByLearner.id,
        'dispute-resolved',
      );
      await call(
        first,
        deletedByLearner.learner,
        'delete',
        `/notifications/${mine.id}`,
      ).expect(204);
      // The learner of the lost split has a phone, to see whether it is pushed.
      await call(first, lostSplit.learner, 'post', '/notifications/devices', {
        token: `phone:${run}-${'x'.repeat(30)}`,
        platform: 'ANDROID',
      }).expect(204);

      ids = [lostReport, lostSplit, lostFree, delivered, deletedByLearner].map(
        (c) => c.id,
      );
      before = await fingerprint(ids);
      missingAtCrash = [
        (await notes(admin.id, lostReport.id, 'admin-dispute')).length,
        (await notes(lostSplit.teacher.id, lostSplit.id, 'dispute-resolved'))
          .length,
        (await notes(lostSplit.learner.id, lostSplit.id, 'dispute-resolved'))
          .length,
        (await notes(lostFree.teacher.id, lostFree.id, 'dispute-resolved'))
          .length,
        (await notes(lostFree.learner.id, lostFree.id, 'dispute-resolved'))
          .length,
        (await notes(delivered.learner.id, delivered.id, 'dispute-resolved'))
          .length,
      ];
      await stop(first); // The crash: everything in its memory is gone.
    });

    afterAll(async () => {
      for (const socket of sockets) socket.disconnect();
      const withRedis = running.find((r) => r.queues.push);
      await withRedis?.queues.push?.obliterate({ force: true });
      await withRedis?.queues.reminders?.obliterate({ force: true });
      while (running.length > 0) await stop(running[0]);
      process.env = savedEnv;
    });

    describe('after the crash, two processes start at the same time', () => {
      let a: Running;
      let b: Running;

      beforeAll(async () => {
        push.send.mockClear();
        [a, b] = await Promise.all([start(), start()]);
        await Promise.all([settled(a), settled(b)]);
      });

      it('at the crash the lost notifications were really missing', () => {
        // Admin, split x2, free x2: none; the delivered decision: one.
        expect(missingAtCrash).toEqual([0, 0, 0, 0, 0, 1]);
        // And the restart's check is what sent them.
        expect(log.join('\n')).toContain(
          'Sent lost dispute notifications again',
        );
      });

      it('the administrators learn about the lost dispute once, without the reason', async () => {
        const [n, ...more] = await notes(
          admin.id,
          lostReport.id,
          'admin-dispute',
        );
        expect(more).toEqual([]);
        expect(n).toMatchObject({
          type: 'SESSION_DISPUTE',
          title: 'New dispute',
          body: `${lostReport.learner.name} reported a problem with a ${skillName} session.`,
        });
        expect(n.body).not.toContain(lostReport.reason);
        // Suspended and unverified administrators, and the students: nothing.
        for (const userId of [
          suspendedAdmin,
          unverifiedAdmin,
          lostReport.teacher.id,
          lostReport.learner.id,
        ]) {
          expect(await notes(userId, lostReport.id, 'admin-dispute')).toEqual(
            [],
          );
        }
      });

      it('both participants learn the lost decision once, with their own credits', async () => {
        for (const [who, credits] of [
          [lostSplit.teacher, ' You received 0.5 credits.'],
          [lostSplit.learner, ' You got 0.5 credits back.'],
        ] as const) {
          const list = await notes(who.id, lostSplit.id, 'dispute-resolved');
          expect(list).toHaveLength(1);
          expect(list[0]).toMatchObject({
            type: 'SESSION_DISPUTE_RESOLVED',
            title: 'Problem reviewed',
            body: decisionBody('the credits are split between you', credits),
          });
        }
        expect(await notes(admin.id, lostSplit.id, 'dispute-resolved')).toEqual(
          [],
        );
      });

      it('a lost decision about a free session uses plain words', async () => {
        for (const who of [lostFree.teacher, lostFree.learner]) {
          const [n] = await notes(who.id, lostFree.id, 'dispute-resolved');
          expect(n.body).toBe(decisionBody('the session counts as completed'));
        }
      });

      it('nothing that was already sent is sent again, not even a deleted one', async () => {
        for (const c of [delivered, deletedByLearner]) {
          expect(
            await notes(c.teacher.id, c.id, 'dispute-resolved'),
          ).toHaveLength(1);
          expect(await notes(admin.id, c.id, 'admin-dispute')).toHaveLength(1);
        }
        expect(
          await notes(delivered.learner.id, delivered.id, 'dispute-resolved'),
        ).toHaveLength(1);
        // The learner deleted it before the crash; it must not come back.
        expect(
          await notes(
            deletedByLearner.learner.id,
            deletedByLearner.id,
            'dispute-resolved',
          ),
        ).toEqual([]);
      });

      it('pays, decides and audits nothing again', async () => {
        expect(await fingerprint(ids)).toEqual(before);
      });

      it('the recovered decision is pushed once to the phone; "New dispute" never', async () => {
        const [n] = await notes(
          lostSplit.learner.id,
          lostSplit.id,
          'dispute-resolved',
        );
        await vi.waitFor(
          () =>
            expect(
              push.send.mock.calls.filter(([, sent]) => sent.id === n.id),
            ).toHaveLength(1),
          { timeout: 15_000, interval: 200 },
        );
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        expect(
          push.send.mock.calls.filter(([, sent]) => sent.id === n.id),
        ).toHaveLength(1);
        expect(
          push.send.mock.calls.filter(
            ([, sent]) => sent.type === 'SESSION_DISPUTE',
          ),
        ).toEqual([]);
      });

      it('repeated and simultaneous checks in both processes change nothing', async () => {
        const count = () =>
          db.notification.count({ where: { entityId: { in: ids } } });
        const was = await count();
        const restart = new Date();
        const results = await Promise.all([
          a.catchUp.recover(restart),
          b.catchUp.recover(restart),
          a.catchUp.recover(restart),
          a.catchUp.tick(),
          b.catchUp.tick(),
        ]);
        expect(await count()).toBe(was);
        expect(await fingerprint(ids)).toEqual(before);
        // Only the deleted one is still "missing" (one participant has it, so it
        // is not re-sent); everything else was found delivered.
        for (const result of results.slice(0, 3)) {
          expect(result).toMatchObject({ reported: 0, resolved: 0 });
        }
      });

      it('a decision lost while running is sent live to the open apps', async () => {
        const c = await report(a, await past(a));
        await silently(a, 'disputeResolved', () =>
          decide(a, c, 'LEARNER_REFUNDED'),
        );
        const teacherEvents = await connect(a, c.teacher);
        const learnerEvents = await connect(a, c.learner);
        const adminEvents = await connect(a, admin);
        expect(await a.catchUp.recover(new Date())).toMatchObject({
          resolved: 1,
        });
        await vi.waitFor(() => {
          expect(learnerEvents.map(([e]) => e)).toEqual(
            expect.arrayContaining(['bookings:changed', 'notification:new']),
          );
          expect(teacherEvents.map(([e]) => e)).toEqual(
            expect.arrayContaining(['bookings:changed', 'notification:new']),
          );
          expect(adminEvents).toContainEqual([
            'disputes:changed',
            { sessionId: c.id },
          ]);
        });
        const live = learnerEvents.find(([e]) => e === 'notification:new')![1];
        expect(live).toMatchObject({
          title: 'Problem reviewed',
          body: decisionBody(
            'the session is cancelled',
            ' You got 1 credit back.',
          ),
        });
        expect(
          JSON.stringify([teacherEvents, learnerEvents, adminEvents]),
        ).not.toMatch(
          new RegExp(`${PRIVATE}|${c.reason}|@${DOMAIN}|${admin.name}`),
        );
      });

      it('a notification that failed without a crash is sent by the next minute’s run', async () => {
        const c = await report(a, await past(a));
        const original = a.notifications.notifyOrThrow.bind(a.notifications);
        let failed = 0;
        const spy = vi
          .spyOn(a.notifications, 'notifyOrThrow')
          .mockImplementation((input, pushIt) => {
            if (input.userId === c.learner.id && failed++ === 0) {
              return Promise.reject(new Error('connection lost'));
            }
            return original(input, pushIt);
          });
        try {
          await decide(a, c, 'SPLIT');
          expect(
            await notes(c.teacher.id, c.id, 'dispute-resolved'),
          ).toHaveLength(1);
          expect(await notes(c.learner.id, c.id, 'dispute-resolved')).toEqual(
            [],
          );
          expect(await a.catchUp.tick()).toMatchObject({ waiting: 0 });
          expect(
            await notes(c.learner.id, c.id, 'dispute-resolved'),
          ).toHaveLength(1);
          await a.catchUp.tick();
          expect(
            await notes(c.learner.id, c.id, 'dispute-resolved'),
          ).toHaveLength(1);
          expect(
            await notes(c.teacher.id, c.id, 'dispute-resolved'),
          ).toHaveLength(1);
        } finally {
          spy.mockRestore();
        }
      });

      describe('a process without Redis', () => {
        it('still sends the lost in-app notifications and live updates, but no push', async () => {
          const c = await report(a, await past(a));
          await call(a, c.learner, 'post', '/notifications/devices', {
            token: `phone2:${run}-${'x'.repeat(30)}`,
            platform: 'ANDROID',
          }).expect(204);
          await silently(a, 'disputeResolved', () => decide(a, c, 'SPLIT'));
          push.send.mockClear();
          const noRedis = await start({ redis: false });
          expect(noRedis.queues.push).toBeUndefined();
          await settled(noRedis);
          const [n] = await notes(c.learner.id, c.id, 'dispute-resolved');
          expect(n.body).toBe(
            decisionBody(
              'the credits are split between you',
              ' You got 0.5 credits back.',
            ),
          );
          expect(
            await notes(c.teacher.id, c.id, 'dispute-resolved'),
          ).toHaveLength(1);
          // No push was queued for it, and none follows later: the processes
          // with Redis find the notification already there.
          await a.catchUp.recover(new Date());
          await new Promise((resolve) => setTimeout(resolve, 2_000));
          expect(
            push.send.mock.calls.filter(([, sent]) => sent.id === n.id),
          ).toEqual([]);
        });
      });

      it('never logs a private note, a reason or an email address', () => {
        const text = log.join('\n');
        expect(text).not.toContain(PRIVATE);
        expect(text).not.toContain(`Reason-${run}`);
        expect(text).not.toContain(`@${DOMAIN}`);
      });
    });
  },
);

describe.runIf(!RESOLUTION_LAUNCHED)(
  'Lost dispute notifications (before the Phase 12 launch)',
  () => {
    it('has nothing to catch up: the catch-up only starts after the launch', () => {
      // Covered by dispute-notification-catch-up.spec.ts ("never starts").
      expect(RESOLUTION_LAUNCHED).toBe(false);
    });
  },
);
