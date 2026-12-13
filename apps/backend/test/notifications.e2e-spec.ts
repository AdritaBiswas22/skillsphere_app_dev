import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Queue, Worker } from 'bullmq';
import { io } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import { NotificationQueues } from '../src/modules/notifications/notification-queues.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { PushSender } from '../src/modules/notifications/push-sender.js';
import { SessionReminders } from '../src/modules/notifications/session-reminders.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { prepareTestDatabase } from './support/test-database.js';

/**
 * Phase 10 end-to-end: the real app, PostgreSQL (isolated test database) and a
 * real Redis on 127.0.0.1:6379 (scripts/start-redis.ps1). Only Firebase is
 * replaced, by a fake that records every push.
 */

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const HOUR = 3_600_000;
type Json = Record<string, any>;

/** A whole-minute ISO time `hours` from now (UTC "Z" form). */
function at(hours: number): string {
  const d = new Date(Date.now() + hours * HOUR);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

describe('Notifications (e2e, isolated test database + Redis)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let queues: NotificationQueues;
  let savedEnv: NodeJS.ProcessEnv;
  let skillId = '';
  const users: Record<string, { id: string; token: string; refresh: string }> =
    {};
  const push = { enabled: true, send: vi.fn() };

  const api = () => request(app.getHttpServer());
  const as = (who: string) => {
    const call = (
      method: 'get' | 'post' | 'patch' | 'delete',
      url: string,
      body?: Json,
    ) =>
      api()
        [method](`/api/v1${url}`)
        .set('Authorization', `Bearer ${users[who].token}`)
        .send(body);
    return {
      get: (url: string) => call('get', url),
      post: (url: string, body: Json = {}) => call('post', url, body),
      patch: (url: string, body: Json = {}) => call('patch', url, body),
      delete: (url: string) => call('delete', url),
    };
  };
  const inbox = async (who: string): Promise<Json[]> =>
    (await as(who).get('/notifications').expect(200)).body.items;
  const unread = async (who: string): Promise<number> =>
    (await as(who).get('/notifications/unread-count').expect(200)).body.unread;

  async function login(key: string) {
    const { body } = await api()
      .post('/api/v1/auth/login')
      .send({ email: email(key), password: PASSWORD })
      .expect(200);
    return { token: body.accessToken, refresh: body.refreshToken };
  }
  const email = (key: string) => `${key.toLowerCase()}.${run}@e2e-ntf.example`;

  /** An open app: the student's live socket connection. */
  async function connect(who: string) {
    const { port } = (
      app.getHttpServer() as unknown as Server
    ).address() as AddressInfo;
    const socket = io(`http://127.0.0.1:${port}/chat`, {
      auth: { token: users[who].token },
      transports: ['websocket'],
      forceNew: true,
    });
    await new Promise((resolve) => socket.once('connect', () => resolve(0)));
    return socket;
  }

  async function student(key: string, passwordHash: string) {
    const { id } = await prisma.user.create({
      data: {
        email: email(key),
        passwordHash,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        profile: { create: { fullName: key, displayName: key } },
        skills: { create: { skillId, type: 'TEACH', level: 'ADVANCED' } },
      },
    });
    users[key] = { id, ...(await login(key)) };
  }

  /** `from` asks `to` to teach them; returns the request id. */
  async function ask(from: string, to: string, hours: number): Promise<string> {
    const { body } = await as(from)
      .post('/learning-requests', {
        recipientId: users[to].id,
        skillId,
        startsAt: at(hours),
        durationMinutes: 60,
        timezone: 'UTC',
      })
      .expect(201);
    return body.id;
  }
  async function book(from: string, to: string, hours: number) {
    const id = await ask(from, to, hours);
    const { body } = await as(to)
      .patch(`/learning-requests/${id}/accept`)
      .expect(200);
    return { requestId: id, session: body.session as Json };
  }

  beforeAll(async () => {
    const { testUrl } = await prepareTestDatabase();
    savedEnv = { ...process.env };
    Object.assign(process.env, {
      DATABASE_URL: testUrl,
      REDIS_URL: 'redis://127.0.0.1:6379',
      MAIL_TRANSPORT: 'memory',
      THROTTLE_LIMIT: '100000',
      AUTH_THROTTLE_LIMIT: '100000',
      ACCOUNT_THROTTLE_LIMIT: '100000',
    });
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PushSender)
      .useValue(push)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
    queues = app.get(NotificationQueues);
    await queues.push!.waitUntilReady(); // Fails here? Start Redis first.

    const category = await prisma.skillCategory.create({
      data: { name: `E2E Ntf ${run}`, slug: `e2e-ntf-${run}` },
    });
    skillId = (
      await prisma.skill.create({
        data: {
          name: `Chess ${run}`,
          slug: `e2e-chess-${run}`,
          categoryId: category.id,
        },
      })
    ).id;
    const hash = await hashPassword(PASSWORD);
    for (const key of ['Lena', 'Tom', 'Rita', 'Otto']) await student(key, hash);
  });

  beforeEach(() => {
    push.send.mockReset().mockResolvedValue('sent');
  });

  afterAll(async () => {
    await queues?.push?.obliterate({ force: true });
    await queues?.reminders?.obliterate({ force: true });
    await app?.close();
    process.env = savedEnv;
  });

  it('a new request notifies the recipient only; they can read and delete it', async () => {
    const id = await ask('Lena', 'Tom', 100);
    const [entry] = await inbox('Tom');
    expect(entry).toMatchObject({
      type: 'LEARNING_REQUEST_RECEIVED',
      body: `Lena wants to learn Chess ${run} from you.`,
      entityId: id,
      isRead: false,
    });
    expect(entry).not.toHaveProperty('dedupeKey');
    expect(await inbox('Lena')).toEqual([]);
    expect(await unread('Tom')).toBe(1);

    // Nobody else can touch it, and can't tell that it exists.
    await as('Lena').patch(`/notifications/${entry.id}/read`).expect(404);
    await as('Lena').delete(`/notifications/${entry.id}`).expect(404);
    await api().get('/api/v1/notifications').expect(401);

    await as('Tom').patch(`/notifications/${entry.id}/read`).expect(204);
    await as('Tom').patch(`/notifications/${entry.id}/read`).expect(204); // again: fine
    expect(await unread('Tom')).toBe(0);

    await as('Tom').patch(`/learning-requests/${id}/reject`).expect(200);
    expect((await inbox('Lena'))[0]).toMatchObject({
      type: 'LEARNING_REQUEST_DECLINED',
      entityId: id,
    });
    await as('Tom').delete(`/notifications/${entry.id}`).expect(204);
    expect(await inbox('Tom')).toEqual([]);
  });

  it('pages newest first and marks everything read', async () => {
    await ask('Otto', 'Rita', 110);
    await ask('Lena', 'Rita', 112);
    const { body } = await as('Rita')
      .get('/notifications?page=1&pageSize=1')
      .expect(200);
    expect(body).toMatchObject({ total: 2, totalPages: 2 });
    expect(body.items[0].body).toContain('Lena');
    await as('Rita').get('/notifications?pageSize=51').expect(400);
    await as('Rita').patch('/notifications/read-all').expect(204);
    expect(await unread('Rita')).toBe(0);
  });

  it('accepting notifies the learner and plans the reminders at the exact times', async () => {
    const { requestId, session } = await book('Otto', 'Tom', 48);
    const types = (await inbox('Otto')).map((n) => [n.type, n.entityId]);
    expect(types).toEqual([
      ['SESSION_BOOKED', session.id],
      ['LEARNING_REQUEST_ACCEPTED', requestId],
    ]);
    expect((await inbox('Tom'))[0].type).toBe('LEARNING_REQUEST_RECEIVED'); // Not their own action.
    const start = Date.parse(session.startsAt);
    await vi.waitFor(async () => {
      for (const lead of [1440, 60, 15]) {
        const job = await queues.reminders!.getJob(
          `${session.id}-${start}-${lead}`,
        );
        expect(job!.timestamp + job!.delay).toBeCloseTo(
          start - lead * 60_000,
          -3, // within half a second
        );
      }
    });
  });

  it('reminds both students once, and never for a moved or cancelled session', async () => {
    const reminders = app.get(SessionReminders);
    const { session } = await book('Rita', 'Otto', 30);
    const job = {
      sessionId: session.id,
      startsAt: Date.parse(session.startsAt),
      leadMinutes: 60,
    };
    const count = async (who: string) =>
      (await inbox(who)).filter(
        (n) => n.type === 'SESSION_REMINDER' && n.entityId === session.id,
      ).length;

    await reminders.send({ ...job, startsAt: job.startsAt + HOUR }); // an old time
    expect(await count('Rita')).toBe(0);
    await reminders.send(job);
    await reminders.send(job); // a repeated job
    expect([await count('Rita'), await count('Otto')]).toEqual([1, 1]);
    const last = { ...job, leadMinutes: 15 };
    await Promise.all([reminders.send(last), reminders.send(last)]);
    expect([await count('Rita'), await count('Otto')]).toEqual([2, 2]);

    await as('Rita').patch(`/sessions/${session.id}/cancel`).expect(200);
    expect((await inbox('Otto'))[0]).toMatchObject({
      type: 'SESSION_CANCELLED',
      body: `Rita cancelled your Chess ${run} session.`,
    });
    expect((await inbox('Rita'))[0].type).not.toBe('SESSION_CANCELLED');
    for (const leadMinutes of [1440, 15])
      await reminders.send({ ...job, leadMinutes });
    expect(await count('Rita')).toBe(2);
  });

  it('every booking change reaches the other student live, and nobody else', async () => {
    const changes: string[] = [];
    const sockets = await Promise.all(
      ['Lena', 'Otto', 'Rita'].map(async (who) => {
        const socket = await connect(who);
        socket.on('bookings:changed', () => changes.push(who));
        return socket;
      }),
    );
    const step = async (action: () => Promise<unknown>, expected: string) => {
      changes.length = 0;
      await action();
      await vi.waitFor(() => expect(changes).toEqual([expected]));
    };
    const session = (who: string, action: string, body?: Json) =>
      as(who).patch(`/sessions/${booked.id}/${action}`, body).expect(200);

    let id = '';
    let booked: Json = {};
    await step(async () => (id = await ask('Lena', 'Otto', 200)), 'Otto');
    await step(
      () => as('Lena').patch(`/learning-requests/${id}/cancel`).expect(200),
      'Otto',
    );
    id = await ask('Lena', 'Otto', 200);
    await step(
      () => as('Otto').patch(`/learning-requests/${id}/reject`).expect(200),
      'Lena',
    );
    id = await ask('Lena', 'Otto', 200);
    await step(async () => {
      const { body } = await as('Otto')
        .patch(`/learning-requests/${id}/accept`)
        .expect(200);
      booked = body.session;
    }, 'Lena');
    const time = { startsAt: at(202), durationMinutes: 60, timezone: 'UTC' };
    const propose = () => session('Lena', 'reschedule', time);
    await step(propose, 'Otto');
    await step(() => session('Lena', 'reschedule/withdraw'), 'Otto');
    await step(propose, 'Otto');
    await step(() => session('Otto', 'reschedule/decline'), 'Lena');
    await step(propose, 'Otto');
    await step(() => session('Otto', 'reschedule/accept'), 'Lena');
    await step(() => session('Otto', 'cancel'), 'Lena');

    ({ session: booked } = await book('Lena', 'Otto', 210));
    await prisma.learningSession.update({
      where: { id: booked.id },
      data: { startsAt: at(-3), endsAt: at(-2) },
    });
    await step(() => session('Otto', 'complete'), 'Lena');
    for (const socket of sockets) socket.close();
  });

  it('a new time notifies the other student, the answer notifies the proposer', async () => {
    const { session } = await book('Rita', 'Lena', 300);
    await prisma.profile.update({
      where: { userId: users.Rita.id },
      data: { timezone: 'Asia/Dhaka' },
    });
    const news = async (who: string) =>
      (await inbox(who))
        .filter((n) => n.type === 'SESSION_RESCHEDULE')
        .filter((n) => n.entityId === session.id)
        .map((n) => n.title);
    const change = (who: string, action: string, body?: Json) =>
      as(who).patch(`/sessions/${session.id}/${action}`, body).expect(200);
    const day = new Date(Date.now() + 20 * 24 * HOUR).toISOString();
    const time = {
      startsAt: `${day.slice(0, 10)}T20:30:00.000Z`, // 2:30 AM in Dhaka.
      durationMinutes: 60,
      timezone: 'UTC',
    };

    await change('Lena', 'reschedule', time);
    await change('Lena', 'reschedule', time); // The app repeats its request.
    expect(await news('Rita')).toEqual(['New time proposed']);
    expect((await inbox('Rita'))[0].body).toMatch(
      /^Lena proposes \w{3}, \w{3} \d+, 2:30 – 3:30 AM GMT\+6 for your Chess \w+ session\.$/,
    );
    expect(await news('Lena')).toEqual([]); // Not their own action.

    await change('Rita', 'reschedule/decline');
    expect(await news('Lena')).toEqual(['New time declined']);
    await change('Lena', 'reschedule', time);
    await change('Rita', 'reschedule/accept');
    expect(await news('Lena')).toEqual([
      'New time accepted',
      'New time declined',
    ]);
    expect((await inbox('Lena'))[0].body).toContain('8:30 – 9:30 PM UTC');
    expect(await news('Rita')).toHaveLength(2); // One per proposal.
    for (const who of ['Tom', 'Otto']) expect(await news(who)).toEqual([]);
  });

  describe('reminders that cannot be stored', () => {
    const FAST = { attempts: 4, backoff: { type: 'fixed', delay: 100 } };
    const lost = { code: 'ECONNREFUSED', name: 'Error', message: 'db down' };
    const refused = Object.assign(new Error('no such user'), { code: '23503' });

    /** Replaces only the database write; everything else is real. */
    const store = () =>
      vi.spyOn(
        app.get(NotificationsService) as unknown as {
          store: (n: unknown) => Promise<unknown>;
        },
        'store',
      );
    const reminderFor = async (hours: number) => {
      const { session } = await book('Rita', 'Lena', hours);
      const data = {
        sessionId: session.id as string,
        startsAt: Date.parse(session.startsAt),
        leadMinutes: 60,
      };
      const got = () =>
        prisma.notification.count({
          where: { entityId: session.id, type: 'SESSION_REMINDER' },
        });
      return { data, got };
    };
    const run = (data: Json) =>
      queues.reminders!.add('remind', data, { ...FAST, jobId: randomUUID() });

    it('are retried until the database is back, without duplicates', async () => {
      const { data, got } = await reminderFor(400);
      const writes = store()
        .mockRejectedValueOnce(lost) // 1st attempt: both fail,
        .mockRejectedValueOnce(lost)
        .mockRejectedValueOnce(lost); // 2nd attempt: one fails.
      const job = await run(data);
      await vi.waitFor(async () =>
        expect(await job.getState()).toBe('completed'),
      );
      expect((await queues.reminders!.getJob(job.id!))!.attemptsMade).toBe(3);
      expect(writes).toHaveBeenCalledTimes(6);
      expect(await got()).toBe(2); // One for each student.

      // A completed job isn't processed again, and a duplicate job adds nothing.
      await queues.reminders!.add('remind', data, { jobId: job.id });
      const copy = await run(data);
      await vi.waitFor(async () =>
        expect(await copy.getState()).toBe('completed'),
      );
      expect(writes).toHaveBeenCalledTimes(8); // Only the duplicate tried.
      expect(await got()).toBe(2);
      writes.mockRestore();
    });

    it.each([
      ['stop after the last attempt of a long outage', lost, 4],
      ['are not retried when the database will never accept them', refused, 1],
    ])('%s', async (_name, error, attempts) => {
      const { data, got } = await reminderFor(410 + attempts * 2);
      const writes = store().mockRejectedValue(error);
      const job = await run(data);
      await vi.waitFor(async () => expect(await job.getState()).toBe('failed'));
      writes.mockRestore();
      expect((await queues.reminders!.getJob(job.id!))!.attemptsMade).toBe(
        attempts,
      );
      expect(await got()).toBe(0);
    });

    it('survive a backend that stops in the middle', async () => {
      const { data, got } = await reminderFor(430);
      const { connection, prefix } = queues;
      const name = 'restart-test';
      const queue = new Queue(name, { connection: connection!, prefix });
      const backend = () => {
        const worker = new Worker(
          name,
          (job) => app.get(SessionReminders).send(job.data),
          {
            connection: connection!,
            prefix,
            lockDuration: 1_000,
            stalledInterval: 500,
          },
        );
        worker.on('error', () => {});
        return worker;
      };
      // The first backend stores one reminder and dies while storing the other.
      const writes = store().mockReturnValueOnce(new Promise(() => {}));
      const first = backend();
      const job = await queue.add('remind', data);
      await vi.waitFor(async () => expect(await got()).toBe(1));
      await first.close(true);
      writes.mockRestore();

      const second = backend();
      await vi.waitFor(
        async () => expect(await job.getState()).toBe('completed'),
        { timeout: 15_000 },
      );
      expect(await got()).toBe(2);
      await second.close();
      await queue.obliterate({ force: true });
      await queue.close();
    });
  });

  it('restores reminder jobs that Redis lost', async () => {
    const { session } = await book('Lena', 'Otto', 5);
    const id = `${session.id}-${Date.parse(session.startsAt)}-60`;
    await vi.waitFor(async () =>
      expect(await queues.reminders!.getJob(id)).toBeDefined(),
    );
    await queues.reminders!.remove(id);
    await app.get(SessionReminders).restore();
    await vi.waitFor(async () =>
      expect(await queues.reminders!.getJob(id)).toBeDefined(),
    );
  });

  it('chat: one entry per conversation, live over the socket, read together with the chat', async () => {
    await ask('Rita', 'Tom', 120); // Links them, so they may chat.
    await as('Tom').patch('/notifications/read-all').expect(204);
    const socket = await connect('Tom');
    const live: Json[] = [];
    socket.on('notification:new', (n: Json) => live.push(n));

    const { body: chat } = await as('Rita')
      .post('/conversations', { participantId: users.Tom.id })
      .expect(200);
    const say = (body: string) =>
      as('Rita')
        .post(`/conversations/${chat.id}/messages`, {
          body,
          clientMessageId: randomUUID(),
        })
        .expect(201);
    await say('Hi Tom!');
    await say('Are you\nthere?');
    await vi.waitFor(() => expect(live).toHaveLength(2));
    socket.close();

    const entries = (await inbox('Tom')).filter(
      (n) => n.type === 'CHAT_MESSAGE',
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      title: 'Rita',
      body: 'Are you there?',
      entityId: chat.id,
      isRead: false,
    });
    expect((await inbox('Rita')).some((n) => n.type === 'CHAT_MESSAGE')).toBe(
      false,
    );
    expect(await unread('Tom')).toBe(1);
    await as('Tom')
      .post(`/conversations/${chat.id}/read`, { seq: 2 })
      .expect(200);
    expect(await unread('Tom')).toBe(0);
  });

  describe('push notifications', () => {
    const device = (name: string) => ({
      token: `${name}:${run}-${'x'.repeat(30)}`,
      platform: 'ANDROID',
    });
    const pushedTo = () =>
      push.send.mock.calls.map(([token]) => (token as string).split(':')[0]);

    it('reaches every signed-in phone, repeats only failures, drops dead tokens', async () => {
      await as('Tom').post('/notifications/devices', device('good'));
      const other = { ...users.Tom };
      for (const name of ['flaky', 'dead', 'signed-out']) {
        Object.assign(users.Tom, await login('Tom'));
        await as('Tom')
          .post('/notifications/devices', device(name))
          .expect(204);
      }
      await api()
        .post('/api/v1/auth/logout')
        .send({ refreshToken: users.Tom.refresh })
        .expect(204);
      users.Tom = other;

      push.send.mockImplementation((token: string) => {
        if (token.startsWith('dead')) return Promise.resolve('dead');
        const first =
          pushedTo().filter((name) => name === 'flaky').length === 1;
        return token.startsWith('flaky') && first
          ? Promise.reject(new Error('FCM is busy'))
          : Promise.resolve('sent');
      });
      await ask('Otto', 'Tom', 130);

      // First attempt: three phones. Retry after 5 s: only the one that failed.
      await vi.waitFor(
        () =>
          expect(pushedTo().toSorted()).toEqual([
            'dead',
            'flaky',
            'flaky',
            'good',
          ]),
        { timeout: 15_000, interval: 200 },
      );
      const left = await prisma.deviceToken.findMany({
        where: { userId: users.Tom.id },
      });
      expect(left.some((d) => d.token.startsWith('dead'))).toBe(false);
    });

    it('a phone belongs to whoever signed in on it last', async () => {
      const shared = device('shared');
      await as('Lena').post('/notifications/devices', shared).expect(204);
      await as('Rita').post('/notifications/devices', shared).expect(204);
      const rows = await prisma.deviceToken.findMany({
        where: { token: shared.token },
      });
      expect(rows.map((row) => row.userId)).toEqual([users.Rita.id]);
      await as('Rita')
        .post('/notifications/devices', { token: 'short', platform: 'ANDROID' })
        .expect(400);
    });
  });
});
