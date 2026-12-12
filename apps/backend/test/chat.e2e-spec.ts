import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { createPgAdapter } from '../src/prisma/pg-adapter.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  databaseName,
  prepareTestDatabase,
  TEST_DATABASE_NAME,
  testDatabaseClient,
} from './support/test-database.js';

/**
 * Phase 9 chat end-to-end: the real app, real HTTP, real Socket.IO and a
 * real PostgreSQL database with the chat triggers and deferred constraint.
 *
 * Runs against the ISOLATED database skillsphere_test (created and migrated
 * by test/support/test-database.ts). Messages are append-only, so this run's
 * fictional students and messages stay in skillsphere_test; skillsphere_dev
 * is only read (row counts before/after must be identical).
 */

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const UNKNOWN_ID = '01900000-0000-7000-8000-000000000000';
const HOUR = 3_600_000;
const PRIVATE =
  /"(email|fullName|firstName|lastName|passwordHash|isDiscoverable|emailVerifiedAt|refreshToken|tokenHash)"/;

type Json = Record<string, any>;
type Ack = Record<string, any>;

function at(hours: number): string {
  const d = new Date(Date.now() + hours * HOUR);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Chat (e2e, isolated test database)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let devDb: PrismaClient;
  let testUrl = '';
  let savedDatabaseUrl: string | undefined;
  let baseUrl = '';
  let devCountsBefore: Record<string, number>;
  let passwordHash: string;
  let universityId = '';
  let skillId = '';
  const users: Record<string, { id: string; token: string; refresh: string }> =
    {};
  const conv: Record<string, string> = {};
  const requests: Record<string, string> = {};
  const sockets: ClientSocket[] = [];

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

  // ─────────────────────────────── socket helpers ───────────────────────────────

  function socketFor(auth: Json): ClientSocket {
    const socket = io(`${baseUrl}/chat`, {
      auth,
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
    return socket;
  }

  /** Connects as a student; rejects with the connect_error data. */
  function connect(who: string): Promise<ClientSocket> {
    return new Promise((resolve, reject) => {
      const socket = socketFor({ token: users[who].token });
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', (e: Error & { data?: Json }) =>
        reject(Object.assign(new Error(e.message), { data: e.data })),
      );
    });
  }

  function connectError(auth: Json): Promise<Json> {
    return new Promise((resolve, reject) => {
      const socket = socketFor(auth);
      socket.once('connect', () => reject(new Error('connected unexpectedly')));
      socket.once('connect_error', (e: Error & { data?: Json }) =>
        resolve({ message: e.message, ...e.data }),
      );
    });
  }

  const emit = (socket: ClientSocket, event: string, payload: unknown) =>
    socket.timeout(5_000).emitWithAck(event, payload) as Promise<Ack>;

  function nextEvent(
    socket: ClientSocket,
    event: string,
    ms = 3_000,
  ): Promise<Json> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no ${event} within ${ms} ms`)),
        ms,
      );
      socket.once(event, (payload: Json) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });
  }

  /** Resolves with the events received during `ms` (expect none). */
  function collect(
    socket: ClientSocket,
    event: string,
    ms = 400,
  ): Promise<Json[]> {
    const seen: Json[] = [];
    const listener = (payload: Json) => seen.push(payload);
    socket.on(event, listener);
    return sleep(ms).then(() => {
      socket.off(event, listener);
      return seen;
    });
  }

  function closeAndWait(socket: ClientSocket): Promise<void> {
    return new Promise((resolve) => {
      if (!socket.connected) return resolve();
      socket.once('disconnect', () => resolve());
      socket.close();
    });
  }

  // ─────────────────────────────── fixtures ───────────────────────────────

  async function student(key: string) {
    const user = await prisma.user.create({
      data: {
        email: `${key.toLowerCase()}.${run}@e2e-chat-${run}.example`,
        passwordHash,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        universityId,
        profile: {
          create: {
            fullName: `Secret Legal ${key} ${run}`,
            displayName: `${key} ${run}`,
          },
        },
        skills: { create: [{ skillId, type: 'TEACH', level: 'ADVANCED' }] },
      },
    });
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    users[key] = {
      id: user.id,
      token: res.body.accessToken,
      refresh: res.body.refreshToken,
    };
  }

  /** `from` sends `to` a pending learning request (the chat link). */
  async function link(
    from: string,
    to: string,
    startHours: number,
  ): Promise<string> {
    const res = await as(from)
      .post('/api/v1/learning-requests', {
        recipientId: users[to].id,
        skillId,
        startsAt: at(startHours),
        durationMinutes: 60,
        timezone: 'Europe/London',
      })
      .expect(201);
    return res.body.id as string;
  }

  const open = async (who: string, other: string) =>
    (
      await as(who)
        .post('/api/v1/conversations', { participantId: users[other].id })
        .expect(200)
    ).body as Json;

  const send = (
    who: string,
    conversationId: string,
    body: string,
    clientMessageId = randomUUID(),
  ) =>
    as(who).post(`/api/v1/conversations/${conversationId}/messages`, {
      body,
      clientMessageId,
    });

  const devCounts = async () => ({
    users: await devDb.user.count(),
    profiles: await devDb.profile.count(),
    skills: await devDb.skill.count(),
    userSkills: await devDb.userSkill.count(),
    universities: await devDb.university.count(),
    learningRequests: await devDb.learningRequest.count(),
    learningSessions: await devDb.learningSession.count(),
    refreshTokens: await devDb.refreshToken.count(),
    conversations: await devDb.conversation.count(),
    messages: await devDb.message.count(),
  });

  beforeAll(async () => {
    const prepared = await prepareTestDatabase();
    testUrl = prepared.testUrl;
    devDb = new PrismaClient({
      adapter: createPgAdapter(prepared.developmentUrl),
    });
    devCountsBefore = await devCounts();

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
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${((app.getHttpServer() as unknown as Server).address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);

    // Safety net: the app under test must be connected to the test database.
    const [{ db }] = await prisma.$queryRaw<
      { db: string }[]
    >`SELECT current_database() AS db`;
    if (db !== TEST_DATABASE_NAME)
      throw new Error(`App is connected to ${db}, not the test database`);

    passwordHash = await hashPassword(PASSWORD);
    universityId = (
      await prisma.university.create({
        data: {
          name: `E2E Chat University ${run}`,
          slug: `e2e-chat-university-${run}`,
          country: 'GB',
        },
      })
    ).id;
    const categoryId = (
      await prisma.skillCategory.create({
        data: { name: `E2E Chat Category ${run}`, slug: `e2e-chat-cat-${run}` },
      })
    ).id;
    skillId = (
      await prisma.skill.create({
        data: {
          name: `E2E${run} Chat Skill`,
          slug: `e2e-chat-skill-${run}`,
          categoryId,
        },
      })
    ).id;

    for (const key of [
      'Lena',
      'Tom',
      'Sam',
      'Otto',
      'Rita',
      'Raj',
      'Cora',
      'Cal',
    ]) {
      await student(key);
    }
    requests.LT = await link('Lena', 'Tom', 48);
    requests.RR = await link('Rita', 'Raj', 50);
    requests.CC = await link('Cora', 'Cal', 52);
    // Sam <-> Tom: accepted request with a scheduled session.
    requests.ST = await link('Sam', 'Tom', 54);
    await as('Tom')
      .patch(`/api/v1/learning-requests/${requests.ST}/accept`)
      .expect(200);
  });

  afterAll(async () => {
    for (const socket of sockets) socket.close();
    await app?.close();
    await devDb?.$disconnect();
    if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDatabaseUrl;
  });

  it('runs against the isolated test database', () => {
    expect(databaseName(testUrl)).toBe(TEST_DATABASE_NAME);
  });

  // ─────────────────────────────── authentication ───────────────────────────────

  it.each([
    ['get', '/api/v1/conversations'],
    ['get', '/api/v1/conversations/unread-count'],
    ['post', '/api/v1/conversations'],
    ['get', `/api/v1/conversations/${UNKNOWN_ID}`],
    ['get', `/api/v1/conversations/${UNKNOWN_ID}/messages`],
    ['post', `/api/v1/conversations/${UNKNOWN_ID}/messages`],
    ['post', `/api/v1/conversations/${UNKNOWN_ID}/read`],
  ] as const)('%s %s requires sign-in', async (method, url) => {
    const res = await api()[method](url).expect(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });

  describe('socket handshake', () => {
    it('rejects a missing token', async () => {
      expect((await connectError({})).code).toBe('AUTH_REQUIRED');
    });

    it('rejects a token sent only in the URL query', async () => {
      const socket = io(`${baseUrl}/chat?token=${users.Lena.token}`, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
      sockets.push(socket);
      const error = await new Promise<Json>((resolve) =>
        socket.once('connect_error', (e: Error & { data?: Json }) =>
          resolve(e.data ?? {}),
        ),
      );
      expect(error.code).toBe('AUTH_REQUIRED');
    });

    it('rejects an invalid or tampered token', async () => {
      expect((await connectError({ token: 'not-a-jwt' })).code).toBe(
        'INVALID_ACCESS_TOKEN',
      );
      const [h, p] = users.Lena.token.split('.');
      expect(
        (await connectError({ token: `${h}.${p}.forged-signature` })).code,
      ).toBe('INVALID_ACCESS_TOKEN');
    });

    it('accepts a valid access token (with or without "Bearer ")', async () => {
      const a = await connect('Otto');
      expect(a.connected).toBe(true);
      const b = socketFor({ token: `Bearer ${users.Otto.token}` });
      await new Promise<void>((resolve, reject) => {
        b.once('connect', () => resolve());
        b.once('connect_error', reject);
      });
      await closeAndWait(a);
      await closeAndWait(b);
    });

    it('rejects a logged-out session, and closes live sockets of that session on their next event', async () => {
      // A second login of Otto, used only here.
      const otto = await prisma.user.findUniqueOrThrow({
        where: { id: users.Otto.id },
      });
      const login = await api()
        .post('/api/v1/auth/login')
        .send({ email: otto.email, password: PASSWORD })
        .expect(200);
      const socket = socketFor({ token: login.body.accessToken });
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });

      await api()
        .post('/api/v1/auth/logout')
        .send({ refreshToken: login.body.refreshToken })
        .expect(204);

      const chatError = nextEvent(socket, 'chat:error');
      const disconnected = new Promise((r) => socket.once('disconnect', r));
      const ack = await emit(socket, 'conversation:read', {
        conversationId: UNKNOWN_ID,
        seq: 1,
      });
      expect(ack).toMatchObject({
        ok: false,
        error: { code: 'SESSION_REVOKED', statusCode: 401 },
      });
      expect((await chatError).code).toBe('SESSION_REVOKED');
      await disconnected;

      expect((await connectError({ token: login.body.accessToken })).code).toBe(
        'SESSION_REVOKED',
      );
    });
  });

  // ─────────────────────────────── opening conversations ───────────────────────────────

  describe('opening conversations', () => {
    it('opens the single conversation of a linked pair, from either side', async () => {
      const fromLena = await open('Lena', 'Tom');
      expect(fromLena).toMatchObject({
        lastSeq: 0,
        lastMessage: null,
        unreadCount: 0,
        canSend: true,
        participant: { userId: users.Tom.id, displayName: `Tom ${run}` },
      });
      expect(JSON.stringify(fromLena)).not.toMatch(PRIVATE);
      const fromTom = await open('Tom', 'Lena');
      expect(fromTom.id).toBe(fromLena.id);
      expect(fromTom.participant.userId).toBe(users.Lena.id);
      conv.LT = fromLena.id;
      conv.ST = (await open('Sam', 'Tom')).id;
      conv.RR = (await open('Rita', 'Raj')).id;
    });

    it('keeps one conversation when both students open it at the same moment', async () => {
      const [a, b] = await Promise.all([
        open('Cora', 'Cal'),
        open('Cal', 'Cora'),
      ]);
      expect(a.id).toBe(b.id);
      conv.CC = a.id;
      const [low, high] = [users.Cora.id, users.Cal.id].sort();
      expect(
        await prisma.conversation.count({
          where: { userLowId: low, userHighId: high },
        }),
      ).toBe(1);
    });

    it('refuses unrelated and unknown students with the same answer, and yourself', async () => {
      for (const participantId of [users.Otto.id, UNKNOWN_ID]) {
        const res = await as('Lena')
          .post('/api/v1/conversations', { participantId })
          .expect(403);
        expect(res.body.code).toBe('CHAT_NOT_ALLOWED');
      }
      const self = await as('Lena')
        .post('/api/v1/conversations', { participantId: users.Lena.id })
        .expect(400);
      expect(self.body.code).toBe('CANNOT_CHAT_WITH_SELF');
      await as('Lena')
        .post('/api/v1/conversations', { participantId: 'nope' })
        .expect(400);
      await as('Lena')
        .post('/api/v1/conversations', {
          participantId: users.Tom.id,
          extra: 1,
        })
        .expect(400);
    });

    it('lists only conversations that have messages', async () => {
      const res = await as('Lena').get('/api/v1/conversations').expect(200);
      expect(res.body.total).toBe(0);
    });

    it('hides other students’ conversations (404 on every operation, REST and socket)', async () => {
      const id = conv.LT;
      for (const res of [
        await as('Otto').get(`/api/v1/conversations/${id}`),
        await as('Otto').get(`/api/v1/conversations/${id}/messages`),
        await send('Otto', id, 'let me in'),
        await as('Otto').post(`/api/v1/conversations/${id}/read`, { seq: 1 }),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('CONVERSATION_NOT_FOUND');
      }
      const otto = await connect('Otto');
      const ack = await emit(otto, 'message:send', {
        conversationId: id,
        body: 'let me in',
        clientMessageId: randomUUID(),
      });
      expect(ack).toMatchObject({
        ok: false,
        error: { code: 'CONVERSATION_NOT_FOUND', statusCode: 404 },
      });
      const read = await emit(otto, 'conversation:read', {
        conversationId: id,
        seq: 1,
      });
      expect(read.error.code).toBe('CONVERSATION_NOT_FOUND');
      await closeAndWait(otto);
      expect(
        await prisma.message.count({ where: { conversationId: id } }),
      ).toBe(0);
    });
  });

  // ─────────────────────────────── messaging ───────────────────────────────

  describe('two linked students chatting', () => {
    let lena: ClientSocket;
    let lena2: ClientSocket;
    let tom: ClientSocket;
    let tom2: ClientSocket;
    const firstClientId = randomUUID();

    beforeAll(async () => {
      lena = await connect('Lena');
      lena2 = await connect('Lena');
      tom = await connect('Tom');
      tom2 = await connect('Tom');
    });

    it('delivers a socket message to the other student and to the sender’s other devices', async () => {
      const toTom = nextEvent(tom, 'message:new');
      const toTom2 = nextEvent(tom2, 'message:new');
      const toLena2 = nextEvent(lena2, 'message:new');
      const echo = collect(lena, 'message:new');
      // Sending moves Lena's watermark: Tom learns it at once (live SEEN).
      const readToTom = nextEvent(tom, 'conversation:read');
      const readEcho = collect(lena, 'conversation:read');
      const before = Date.now();

      const ack = await emit(lena, 'message:send', {
        conversationId: conv.LT,
        body: '  Hi Tom!\r\nDoes Thursday work?  ',
        clientMessageId: firstClientId,
      });
      expect(ack).toMatchObject({
        ok: true,
        duplicate: false,
        message: {
          conversationId: conv.LT,
          seq: 1,
          senderId: users.Lena.id,
          body: 'Hi Tom!\nDoes Thursday work?',
          clientMessageId: firstClientId,
          status: 'SENT',
        },
      });
      const createdAt = Date.parse(ack.message.createdAt);
      expect(createdAt).toBeGreaterThanOrEqual(before - 2_000);
      expect(createdAt).toBeLessThanOrEqual(Date.now() + 2_000);

      const received = await toTom;
      expect(received.message).toMatchObject({
        id: ack.message.id,
        seq: 1,
        status: null,
        clientMessageId: null,
      });
      expect(received.conversation).toMatchObject({
        id: conv.LT,
        lastSeq: 1,
        unreadCount: 1,
      });
      expect((await toTom2).message.id).toBe(ack.message.id);
      const own = await toLena2;
      expect(own.message.status).toBe('SENT');
      expect(own.conversation.unreadCount).toBe(0);
      expect(await echo).toHaveLength(0); // the sending socket gets the ack instead
      expect(await readToTom).toEqual({
        conversationId: conv.LT,
        userId: users.Lena.id,
        lastReadSeq: 1,
      });
      expect(await readEcho).toHaveLength(0);
    });

    it('ignores client-supplied identity or timestamps (rejects unknown fields)', async () => {
      const ack = await emit(lena, 'message:send', {
        conversationId: conv.LT,
        body: 'spoof',
        clientMessageId: randomUUID(),
        senderId: users.Tom.id,
        createdAt: '2020-01-01T00:00:00Z',
      });
      expect(ack.ok).toBe(false);
      expect(ack.error.code).toBe('VALIDATION_FAILED');
      expect(ack.error.message).toEqual(
        expect.arrayContaining([
          'property senderId should not exist',
          'property createdAt should not exist',
        ]),
      );
    });

    it('delivers a REST message to all of the other student’s sockets', async () => {
      const toLena = nextEvent(lena, 'message:new');
      const res = await send('Tom', conv.LT, 'Thursday is great.').expect(201);
      expect(res.body).toMatchObject({
        duplicate: false,
        message: { seq: 2, senderId: users.Tom.id },
      });
      expect((await toLena).message).toMatchObject({
        seq: 2,
        body: 'Thursday is great.',
      });
    });

    it('keeps messages strictly ordered with gap-free sequence numbers', async () => {
      for (let i = 1; i <= 5; i += 1) {
        const ack = await emit(lena, 'message:send', {
          conversationId: conv.LT,
          body: `ordered ${i}`,
          clientMessageId: randomUUID(),
        });
        expect(ack.message.seq).toBe(2 + i);
      }
      const page = await as('Tom')
        .get(`/api/v1/conversations/${conv.LT}/messages`)
        .expect(200);
      expect(page.body.items.map((m: Json) => m.seq)).toEqual([
        1, 2, 3, 4, 5, 6, 7,
      ]);
      expect(page.body.items.slice(2).map((m: Json) => m.body)).toEqual(
        [1, 2, 3, 4, 5].map((i) => `ordered ${i}`),
      );
      expect(page.body).toMatchObject({
        hasMore: false,
        lastSeq: 7,
        canSend: true,
      });
    });

    it('returns the stored message for a retried clientMessageId (socket and REST), without a duplicate', async () => {
      const silence = collect(tom, 'message:new');
      const retry = await emit(lena, 'message:send', {
        conversationId: conv.LT,
        body: 'different text, same id',
        clientMessageId: firstClientId,
      });
      expect(retry).toMatchObject({
        ok: true,
        duplicate: true,
        message: { seq: 1, body: 'Hi Tom!\nDoes Thursday work?' },
      });
      const rest = await send('Lena', conv.LT, 'again', firstClientId).expect(
        201,
      );
      expect(rest.body).toMatchObject({ duplicate: true, message: { seq: 1 } });
      expect(await silence).toHaveLength(0);
      expect(
        await prisma.message.count({ where: { conversationId: conv.LT } }),
      ).toBe(7);
    });

    it('refuses reusing a clientMessageId in another conversation', async () => {
      const id = randomUUID();
      await send('Tom', conv.LT, 'one', id).expect(201);
      const res = await send('Tom', conv.ST, 'two', id).expect(409);
      expect(res.body.code).toBe('CLIENT_MESSAGE_ID_CONFLICT');
    });

    it('validates message bodies the same way on both paths', async () => {
      const cases: [unknown, string][] = [
        ['   \n\t  ', 'body must not be blank'],
        ['x'.repeat(2001), 'body must be at most 2000 characters'],
        ['bell \u0007', 'body must not contain control characters'],
        [42, 'body must be text'],
      ];
      for (const [body, problem] of cases) {
        const ack = await emit(lena, 'message:send', {
          conversationId: conv.LT,
          body,
          clientMessageId: randomUUID(),
        });
        expect(ack.error).toMatchObject({
          code: 'VALIDATION_FAILED',
          statusCode: 400,
        });
        expect(ack.error.message).toContain(problem);
        const res = await send('Lena', conv.LT, body as string).expect(400);
        expect(res.body.message).toContain(problem);
      }
      for (const payload of [null, 'text', [1, 2]]) {
        const ack = await emit(lena, 'message:send', payload);
        expect(ack.error.code).toBe('VALIDATION_FAILED');
      }
      const badId = await emit(lena, 'message:send', {
        conversationId: 'x',
        body: 'hi',
        clientMessageId: 'y',
      });
      expect(badId.error.message).toEqual(
        expect.arrayContaining([
          'conversationId must be a UUID',
          'clientMessageId must be a UUID',
        ]),
      );
    });

    it('accepts 2,000 characters counted like PostgreSQL (emoji = 1)', async () => {
      const body = '😀'.repeat(2000); // 4,000 UTF-16 units, 2,000 characters
      const ack = await emit(lena, 'message:send', {
        conversationId: conv.LT,
        body,
        clientMessageId: randomUUID(),
      });
      expect(ack.ok).toBe(true);
      expect(ack.message.body).toBe(body);
    });

    it('updates read receipts forward only and tells the other student', async () => {
      const { lastSeq } = (
        await as('Tom').get(`/api/v1/conversations/${conv.LT}`).expect(200)
      ).body;
      expect(
        (await as('Tom').get('/api/v1/conversations/unread-count').expect(200))
          .body,
      ).toEqual({
        conversations: 1,
        // Sending moves your own watermark: Tom wrote #8, so only #9 is unread.
        messages: lastSeq - 8,
      });

      const toLena = nextEvent(lena, 'conversation:read');
      const toTom2 = nextEvent(tom2, 'conversation:read');
      const ack = await emit(tom, 'conversation:read', {
        conversationId: conv.LT,
        seq: lastSeq,
      });
      expect(ack).toMatchObject({
        ok: true,
        read: {
          conversationId: conv.LT,
          lastReadSeq: lastSeq,
          lastSeq,
          unreadCount: 0,
        },
      });
      expect(await toLena).toEqual({
        conversationId: conv.LT,
        userId: users.Tom.id,
        lastReadSeq: lastSeq,
      });
      expect((await toTom2).lastReadSeq).toBe(lastSeq);

      // Backwards: ignored, no event.
      const silence = collect(lena, 'conversation:read');
      const back = await emit(tom, 'conversation:read', {
        conversationId: conv.LT,
        seq: 1,
      });
      expect(back.read.lastReadSeq).toBe(lastSeq);
      expect(await silence).toHaveLength(0);

      // Lena now sees her messages as SEEN.
      const page = await as('Lena')
        .get(`/api/v1/conversations/${conv.LT}/messages`)
        .expect(200);
      const mine = page.body.items.filter(
        (m: Json) => m.senderId === users.Lena.id,
      );
      expect(mine.every((m: Json) => m.status === 'SEEN')).toBe(true);
      expect(
        page.body.items
          .filter((m: Json) => m.senderId === users.Tom.id)
          .every((m: Json) => m.status === null),
      ).toBe(true);

      // A new message is SENT until Tom reads it; seq beyond the end is capped.
      const next = await emit(lena, 'message:send', {
        conversationId: conv.LT,
        body: 'one more',
        clientMessageId: randomUUID(),
      });
      expect(next.message.status).toBe('SENT');
      const capped = await as('Tom')
        .post(`/api/v1/conversations/${conv.LT}/read`, { seq: 999_999 })
        .expect(200);
      expect(capped.body).toMatchObject({
        lastReadSeq: next.message.seq,
        unreadCount: 0,
      });
      const stored = await prisma.conversation.findUniqueOrThrow({
        where: { id: conv.LT },
      });
      expect(
        Math.max(stored.lowLastReadSeq, stored.highLastReadSeq),
      ).toBeLessThanOrEqual(stored.lastSeq);
    });

    it('lists conversations with the other student’s public card, last message and unread count', async () => {
      await send('Sam', conv.ST, 'Looking forward to our session').expect(201);
      await send('Tom', conv.LT, 'See you then!').expect(201);
      const res = await as('Lena').get('/api/v1/conversations').expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({
        id: conv.LT,
        participant: { userId: users.Tom.id, displayName: `Tom ${run}` },
        lastMessage: { body: 'See you then!', senderId: users.Tom.id },
        unreadCount: 1,
        canSend: true,
      });
      expect(JSON.stringify(res.body)).not.toMatch(PRIVATE);
      const tomList = await as('Tom').get('/api/v1/conversations').expect(200);
      expect(tomList.body.items.map((c: Json) => c.id)).toEqual([
        conv.LT,
        conv.ST,
      ]); // most recent first
    });

    it('makes the conversation read-only when the link ends, keeping history', async () => {
      await as('Lena')
        .patch(`/api/v1/learning-requests/${requests.LT}/cancel`)
        .expect(200);

      const rest = await send('Lena', conv.LT, 'still there?').expect(403);
      expect(rest.body.code).toBe('CONVERSATION_READ_ONLY');
      const socketAck = await emit(tom, 'message:send', {
        conversationId: conv.LT,
        body: 'hello?',
        clientMessageId: randomUUID(),
      });
      expect(socketAck.error).toMatchObject({
        code: 'CONVERSATION_READ_ONLY',
        statusCode: 403,
      });

      const history = await as('Lena')
        .get(`/api/v1/conversations/${conv.LT}/messages`)
        .expect(200);
      expect(history.body.canSend).toBe(false);
      expect(history.body.items.length).toBeGreaterThan(0);
      expect(
        (await as('Lena').get(`/api/v1/conversations/${conv.LT}`).expect(200))
          .body.canSend,
      ).toBe(false);
      expect((await open('Tom', 'Lena')).id).toBe(conv.LT); // existing conversation still opens
      await as('Lena')
        .post(`/api/v1/conversations/${conv.LT}/read`, { seq: 999 })
        .expect(200);
      // A retry of an already stored message is still answered idempotently.
      const retry = await send('Lena', conv.LT, 'x', firstClientId).expect(201);
      expect(retry.body.duplicate).toBe(true);

      // A session link (accepted request + scheduled session) keeps chat open.
      await send('Sam', conv.ST, 'Still on for Thursday?').expect(201);
    });

    afterAll(async () => {
      for (const s of [lena, lena2, tom, tom2]) if (s) await closeAndWait(s);
    });
  });

  // ─────────────────────────────── limits ───────────────────────────────

  describe('limits', () => {
    it('allows 20 messages per 10 seconds per user (socket and REST together)', async () => {
      const rita = await connect('Rita');
      for (let i = 1; i <= 19; i += 1) {
        const ack = await emit(rita, 'message:send', {
          conversationId: conv.RR,
          body: `burst ${i}`,
          clientMessageId: randomUUID(),
        });
        expect(ack.ok).toBe(true);
      }
      await send('Rita', conv.RR, 'burst 20').expect(201);
      const limited = await emit(rita, 'message:send', {
        conversationId: conv.RR,
        body: 'burst 21',
        clientMessageId: randomUUID(),
      });
      expect(limited.error).toMatchObject({
        code: 'RATE_LIMITED',
        statusCode: 429,
      });
      expect(limited.error.retryAfterMs).toBeGreaterThan(0);
      expect(limited.error.retryAfterMs).toBeLessThanOrEqual(10_000);
      const rest = await send('Rita', conv.RR, 'burst 22').expect(429);
      expect(rest.body.code).toBe('RATE_LIMITED');
      // The other student is not affected.
      await send('Raj', conv.RR, 'calm down').expect(201);
      expect(
        (
          await prisma.conversation.findUniqueOrThrow({
            where: { id: conv.RR },
          })
        ).lastSeq,
      ).toBe(21);
      await closeAndWait(rita);
    });

    it('allows at most 5 open connections per user', async () => {
      const open5 = [];
      for (let i = 0; i < 5; i += 1) open5.push(await connect('Raj'));
      const refused = await connectError({ token: users.Raj.token });
      expect(refused.code).toBe('TOO_MANY_CONNECTIONS');

      await closeAndWait(open5[0]);
      await sleep(200); // let the server process the disconnect
      const again = await connect('Raj');
      expect(again.connected).toBe(true);
      for (const s of [...open5.slice(1), again]) await closeAndWait(s);
    });
  });

  // ─────────────────────────────── reconnect & history ───────────────────────────────

  describe('reconnection and history paging', () => {
    it('recovers messages missed while offline with afterSeq', async () => {
      const cal = await connect('Cal');
      await send('Cora', conv.CC, 'before the tunnel').expect(201);
      const { lastSeq: seenUpTo } = (
        await as('Cal').get(`/api/v1/conversations/${conv.CC}`).expect(200)
      ).body;
      await closeAndWait(cal);

      for (const text of ['missed 1', 'missed 2', 'missed 3'])
        await send('Cora', conv.CC, text).expect(201);

      const back = await connect('Cal');
      const page = await as('Cal')
        .get(`/api/v1/conversations/${conv.CC}/messages`, {
          afterSeq: seenUpTo,
        })
        .expect(200);
      expect(page.body.items.map((m: Json) => m.body)).toEqual([
        'missed 1',
        'missed 2',
        'missed 3',
      ]);
      expect(page.body.items.map((m: Json) => m.seq)).toEqual([
        seenUpTo + 1,
        seenUpTo + 2,
        seenUpTo + 3,
      ]);
      expect(page.body.hasMore).toBe(false);

      const first = await as('Cal')
        .get(`/api/v1/conversations/${conv.CC}/messages`, {
          afterSeq: seenUpTo,
          limit: 2,
        })
        .expect(200);
      expect(first.body).toMatchObject({ hasMore: true });
      const rest = await as('Cal')
        .get(`/api/v1/conversations/${conv.CC}/messages`, {
          afterSeq: first.body.items[1].seq,
          limit: 2,
        })
        .expect(200);
      expect(rest.body.items.map((m: Json) => m.body)).toEqual(['missed 3']);
      expect(rest.body.hasMore).toBe(false);

      // And live delivery works again on the new socket.
      const live = nextEvent(back, 'message:new');
      await send('Cora', conv.CC, 'welcome back').expect(201);
      expect((await live).message.body).toBe('welcome back');
      await closeAndWait(back);
    });

    it('pages older history with beforeSeq (30 per page) and validates the query', async () => {
      const page = await as('Raj')
        .get(`/api/v1/conversations/${conv.RR}/messages`)
        .expect(200);
      expect(page.body.items).toHaveLength(21);
      const older = await as('Raj')
        .get(`/api/v1/conversations/${conv.RR}/messages`, {
          beforeSeq: 11,
          limit: 5,
        })
        .expect(200);
      expect(older.body.items.map((m: Json) => m.seq)).toEqual([
        6, 7, 8, 9, 10,
      ]);
      expect(older.body.hasMore).toBe(true);
      const both = await as('Raj')
        .get(`/api/v1/conversations/${conv.RR}/messages`, {
          beforeSeq: 5,
          afterSeq: 1,
        })
        .expect(400);
      expect(both.body.code).toBe('INVALID_HISTORY_QUERY');
      await as('Raj')
        .get(`/api/v1/conversations/${conv.RR}/messages`, { limit: 31 })
        .expect(400);
    });
  });

  // ─────────────────────────────── concurrency & transactions ───────────────────────────────

  describe('concurrency and transactions (real COMMITs)', () => {
    let dbA: PrismaClient;
    let dbB: PrismaClient;
    let observer: PrismaClient;

    beforeAll(() => {
      // Three independent connection pools = genuinely separate database sessions.
      dbA = testDatabaseClient(testUrl);
      dbB = testDatabaseClient(testUrl);
      observer = testDatabaseClient(testUrl);
    });
    afterAll(async () => {
      await Promise.all([
        dbA?.$disconnect(),
        dbB?.$disconnect(),
        observer?.$disconnect(),
      ]);
    });

    const lastSeqOf = async (id: string) =>
      (await prisma.conversation.findUniqueOrThrow({ where: { id } })).lastSeq;

    it('serialises concurrent API sends from both students: unique, gap-free numbers', async () => {
      const start = await lastSeqOf(conv.CC);
      const results = await Promise.all(
        Array.from({ length: 16 }, (_, i) =>
          send(i % 2 ? 'Cora' : 'Cal', conv.CC, `parallel ${i}`),
        ),
      );
      expect(results.every((r) => r.status === 201)).toBe(true);
      const seqs = results
        .map((r) => r.body.message.seq as number)
        .sort((a, b) => a - b);
      expect(seqs).toEqual(Array.from({ length: 16 }, (_, i) => start + 1 + i));
      expect(await lastSeqOf(conv.CC)).toBe(start + 16);
      const stored = await prisma.message.findMany({
        where: { conversationId: conv.CC },
        orderBy: { seq: 'asc' },
      });
      expect(stored.map((m) => m.seq)).toEqual(
        Array.from({ length: start + 16 }, (_, i) => i + 1),
      );
    });

    it('makes a second connection wait for the first one’s row lock, then gives it the next number', async () => {
      const id = conv.CC;
      let allocatedA!: () => void;
      const aAllocated = new Promise<void>((r) => (allocatedA = r));
      let finishA!: () => void;
      const aMayFinish = new Promise<void>((r) => (finishA = r));
      let seqA = 0;
      let seqB = 0;
      let bCommitted = false;

      const txA = dbA.$transaction(
        async (tx) => {
          const [row] = await tx.$queryRaw<{ seq: number }[]>`
            UPDATE conversations SET last_seq = last_seq + 1, last_message_at = now()
             WHERE id = ${id}::uuid RETURNING last_seq AS seq`;
          seqA = row.seq;
          allocatedA();
          await aMayFinish;
          await tx.$executeRaw`
            INSERT INTO messages (id, conversation_id, sender_id, seq, body, client_message_id)
            VALUES (uuidv7(), ${id}::uuid, ${users.Cora.id}::uuid, ${seqA}::int, 'from connection A', ${randomUUID()}::uuid)`;
        },
        { timeout: 20_000, maxWait: 5_000 },
      );
      await aAllocated;

      const txB = dbB
        .$transaction(
          async (tx) => {
            const [row] = await tx.$queryRaw<{ seq: number }[]>`
              UPDATE conversations SET last_seq = last_seq + 1, last_message_at = now()
               WHERE id = ${id}::uuid RETURNING last_seq AS seq`;
            seqB = row.seq;
            await tx.$executeRaw`
              INSERT INTO messages (id, conversation_id, sender_id, seq, body, client_message_id)
              VALUES (uuidv7(), ${id}::uuid, ${users.Cal.id}::uuid, ${seqB}::int, 'from connection B', ${randomUUID()}::uuid)`;
          },
          { timeout: 20_000, maxWait: 5_000 },
        )
        .then(() => {
          bCommitted = true;
        });

      // B is blocked on A's row lock (visible in pg_stat_activity), not finished.
      let waiting = 0;
      for (let i = 0; i < 40 && waiting === 0; i += 1) {
        await sleep(50);
        const [row] = await observer.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'
             AND query LIKE '%UPDATE conversations SET last_seq%'`;
        waiting = row.n;
      }
      expect(waiting).toBe(1);
      expect(bCommitted).toBe(false);

      finishA();
      await txA;
      await txB;
      expect(seqB).toBe(seqA + 1);
      const rows = await prisma.message.findMany({
        where: { conversationId: id, seq: { in: [seqA, seqB] } },
        orderBy: { seq: 'asc' },
      });
      expect(rows.map((m) => m.body)).toEqual([
        'from connection A',
        'from connection B',
      ]);
    });

    it('rejects at real COMMIT a counter increment without its message (deferred constraint)', async () => {
      const before = await lastSeqOf(conv.CC);
      const attempt = dbA.$transaction(async (tx) => {
        await tx.$executeRaw`
          UPDATE conversations SET last_seq = last_seq + 1, last_message_at = now()
           WHERE id = ${conv.CC}::uuid`;
        // The statement itself succeeds; the check runs at COMMIT.
      });
      await expect(attempt).rejects.toThrow(
        /conversations_seq_has_message|was allocated/,
      );
      expect(await lastSeqOf(conv.CC)).toBe(before);
    });

    it('rolls back the allocated number when the message insert fails', async () => {
      const before = await lastSeqOf(conv.CC);
      const attempt = dbA.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw<{ seq: number }[]>`
          UPDATE conversations SET last_seq = last_seq + 1, last_message_at = now()
           WHERE id = ${conv.CC}::uuid RETURNING last_seq AS seq`;
        await tx.$executeRaw`
          INSERT INTO messages (id, conversation_id, sender_id, seq, body, client_message_id)
          VALUES (uuidv7(), ${conv.CC}::uuid, ${users.Cora.id}::uuid, ${row.seq}::int, '   ', ${randomUUID()}::uuid)`;
      });
      await expect(attempt).rejects.toThrow(/messages_body_not_blank/);
      expect(await lastSeqOf(conv.CC)).toBe(before);
      // The next real send gets exactly the next number.
      const res = await send('Cora', conv.CC, 'after the failure').expect(201);
      expect(res.body.message.seq).toBe(before + 1);
    });

    it('stores one message when the same clientMessageId is sent twice at the same moment', async () => {
      const before = await lastSeqOf(conv.CC);
      const clientMessageId = randomUUID();
      const [a, b] = await Promise.all([
        send('Cal', conv.CC, 'twin', clientMessageId),
        send('Cal', conv.CC, 'twin', clientMessageId),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.body.message.id).toBe(b.body.message.id);
      expect(new Set([a.body.duplicate, b.body.duplicate])).toEqual(
        new Set([false, true]),
      );
      expect(await lastSeqOf(conv.CC)).toBe(before + 1);
      expect(
        await prisma.message.count({
          where: { senderId: users.Cal.id, clientMessageId },
        }),
      ).toBe(1);
    });

    it('keeps messages append-only at the database level', async () => {
      await expect(
        prisma.message.deleteMany({ where: { conversationId: conv.CC } }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.message.updateMany({
          where: { conversationId: conv.CC },
          data: { body: 'edited' },
        }),
      ).rejects.toThrow(/append-only/);
    });
  });

  // ─────────────────────────────── development database ───────────────────────────────

  it('left skillsphere_dev completely unchanged (no chat data there)', async () => {
    expect(await devCounts()).toEqual(devCountsBefore);
    expect(devCountsBefore.conversations).toBe(0);
    expect(devCountsBefore.messages).toBe(0);
  });
});
