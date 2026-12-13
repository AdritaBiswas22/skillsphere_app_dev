import { randomUUID } from 'node:crypto';
import type { INestApplication, LoggerService } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TokenVerifier } from 'livekit-server-sdk';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import { RESOLUTION_LAUNCHED } from '../src/modules/admin/disputes/resolution-launch.js';
import { LAUNCHED } from '../src/modules/credits/launch.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { VideoRooms } from '../src/modules/video/video-rooms.js';
import { FakeLiveKit } from './support/fake-livekit.js';
import {
  prepareTestDatabase,
  TEST_DATABASE_NAME,
} from './support/test-database.js';

/**
 * Video classes end-to-end, on the isolated test database.
 * LiveKit is never contacted: a stand-in answers instead.
 */

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const LIVEKIT = {
  LIVEKIT_URL: 'wss://e2e-project.livekit.example',
  LIVEKIT_API_KEY: 'e2e-livekit-key',
  LIVEKIT_API_SECRET: 'e2e-livekit-secret-that-is-long-enough-01',
};

type Json = Record<string, any>;

/** A whole-minute time, `hours` from now. */
function at(hours: number): string {
  const d = new Date(Date.now() + hours * HOUR);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

describe('Video classes (e2e, test database)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let savedDatabaseUrl: string | undefined;
  let skillId = '';
  const token: Record<string, string> = {};
  const id: Record<string, string> = {};
  let nextStart = 48;

  const liveKit = new FakeLiveKit();
  let answer = liveKit.fetch;
  /** Everything the backend logs, and every token it hands out. */
  const log: string[] = [];
  const videoTokens: string[] = [];

  const send = (
    who: string,
    method: 'post' | 'patch',
    path: string,
    body: Json = {},
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .send(body)
      .set('Authorization', `Bearer ${token[who]}`);

  async function student(who: string) {
    const email = `${who}.${run}@e2e-video-${run}.example`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hashPassword(PASSWORD),
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        universityId: id.university,
        profile: {
          create: { fullName: `${who} ${run}`, displayName: `${who} ${run}` },
        },
        skills: { create: { skillId, type: 'TEACH', level: 'ADVANCED' } },
      },
    });
    const { body } = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    id[who] = user.id;
    token[who] = body.accessToken;
  }

  /** A booked 1-hour session of the learner and the teacher, in the future. */
  async function book(): Promise<string> {
    const asked = await send('learner', 'post', '/learning-requests', {
      recipientId: id.teacher,
      skillId,
      startsAt: at((nextStart += 2)),
      durationMinutes: 60,
      timezone: 'Asia/Dhaka',
    }).expect(201);
    const accepted = await send(
      'teacher',
      'patch',
      `/learning-requests/${asked.body.id}/accept`,
    ).expect(200);
    return accepted.body.session.id;
  }

  /** Only tests can move a session to now or to the past. */
  const moveTo = (session: string, minutes: number) => {
    const start = Date.now() + minutes * MINUTE;
    return prisma.learningSession.update({
      where: { id: session },
      data: { startsAt: new Date(start), endsAt: new Date(start + HOUR) },
    });
  };

  /** A session that is open for joining. Cancelled again afterwards, so the next one fits. */
  async function withOpenSession(test: (session: string) => Promise<void>) {
    const session = await book();
    await moveTo(session, 10);
    try {
      await test(session);
    } finally {
      await send('learner', 'patch', `/sessions/${session}/cancel`);
    }
  }

  const join = (who: string, session: string) =>
    send(who, 'post', `/sessions/${session}/video/join`);

  async function joined(who: string, session: string) {
    const { body } = await join(who, session).expect(200);
    videoTokens.push(body.token);
    return body as { url: string; token: string; expiresAt: string };
  }

  async function refused(
    who: string,
    session: string,
    status: number,
    code: string,
  ) {
    const { body } = await join(who, session).expect(status);
    expect(body.code).toBe(code);
    expect(body.token).toBeUndefined();
    return body as Json;
  }

  /** The check of all rooms that also runs every minute. */
  const checked = async () => {
    const rooms = app.get(VideoRooms);
    rooms.check();
    await (rooms as unknown as { running: Promise<void> }).running;
  };

  const read = (jwt: string) =>
    new TokenVerifier(
      LIVEKIT.LIVEKIT_API_KEY,
      LIVEKIT.LIVEKIT_API_SECRET,
    ).verify(jwt);

  beforeAll(async () => {
    const { testUrl } = await prepareTestDatabase();
    savedDatabaseUrl = process.env.DATABASE_URL;
    Object.assign(process.env, {
      ...LIVEKIT,
      DATABASE_URL: testUrl,
      MAIL_TRANSPORT: 'memory',
      THROTTLE_LIMIT: '100000',
      AUTH_THROTTLE_LIMIT: '100000',
      ACCOUNT_THROTTLE_LIMIT: '100000',
    });
    vi.stubGlobal('fetch', ((...call) => answer(...call)) as typeof fetch);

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
    await app.init();
    prisma = app.get(PrismaService);
    const [{ db }] = await prisma.$queryRaw<
      { db: string }[]
    >`SELECT current_database() AS db`;
    if (db !== TEST_DATABASE_NAME)
      throw new Error(`connected to ${db}, not the test database`);

    const name = `E2E Video ${run}`;
    const slug = `e2e-video-${run}`;
    id.university = (
      await prisma.university.create({ data: { name, slug, country: 'BD' } })
    ).id;
    const category = await prisma.skillCategory.create({
      data: { name, slug },
    });
    skillId = (
      await prisma.skill.create({
        data: { name, slug, categoryId: category.id, isActive: true },
      })
    ).id;
    for (const who of ['teacher', 'learner', 'stranger']) await student(who);
  });

  beforeEach(() => {
    liveKit.reset();
    answer = liveKit.fetch;
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllGlobals();
    for (const name of Object.keys(LIVEKIT)) process.env[name] = '';
    if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDatabaseUrl;
  });

  it('lets the teacher and the learner into the same room, and nobody else', async () => {
    await withOpenSession(async (session) => {
      const teacher = await joined('teacher', session);
      const learner = await joined('learner', session);

      expect(Object.keys(teacher).sort()).toEqual([
        'expiresAt',
        'token',
        'url',
      ]);
      expect(teacher.url).toBe(LIVEKIT.LIVEKIT_URL);
      const left = Date.parse(teacher.expiresAt) - Date.now();
      expect(left).toBeGreaterThan(4 * MINUTE);
      expect(left).toBeLessThanOrEqual(5 * MINUTE);

      const [a, b] = [await read(teacher.token), await read(learner.token)];
      expect([a.sub, b.sub]).toEqual([id.teacher, id.learner]);
      expect(a.video?.room).toBe(b.video?.room);
      expect(a.video?.room).not.toContain(session);
      expect(a.exp! - a.nbf!).toBe(300);

      await refused('stranger', session, 404, 'SESSION_NOT_FOUND');
      await request(app.getHttpServer())
        .post(`/api/v1/sessions/${session}/video/join`)
        .expect(401);
    });
  });

  it('refuses unknown sessions and invalid ids', async () => {
    const unknown = '01900000-0000-7000-8000-000000000000';
    await refused('learner', unknown, 404, 'SESSION_NOT_FOUND');
    await join('learner', 'not-an-id').expect(400);
    expect(liveKit.calls).not.toContain('CreateRoom');
  });

  it('opens 15 minutes before the start and closes 15 minutes after the end', async () => {
    const session = await book();
    await refused('learner', session, 409, 'VIDEO_NOT_OPEN');
    await moveTo(session, 16);
    await refused('learner', session, 409, 'VIDEO_NOT_OPEN');
    await moveTo(session, 14);
    await joined('learner', session);
    await moveTo(session, -60 - 14);
    await joined('teacher', session);
    await moveTo(session, -60 - 16);
    await refused('teacher', session, 409, 'VIDEO_CLOSED');
    await moveTo(session, -1200); // Out of the way.
  });

  it('follows the accepted time, not a proposed one', async () => {
    const session = await book();
    const soon = new Date(Date.now() + 10 * MINUTE).toISOString();
    await send('learner', 'patch', `/sessions/${session}/reschedule`, {
      startsAt: soon.replace(/:\d\d\.\d+Z$/, ':00.000Z'),
      durationMinutes: 60,
      timezone: 'Asia/Dhaka',
    }).expect(200);
    await refused('learner', session, 409, 'VIDEO_NOT_OPEN');
    await send(
      'teacher',
      'patch',
      `/sessions/${session}/reschedule/accept`,
    ).expect(200);
    await joined('learner', session);

    await send('learner', 'patch', `/sessions/${session}/cancel`).expect(200);
    await refused('learner', session, 409, 'SESSION_NOT_SCHEDULED');
  });

  it('cancelling disconnects both students and closes the room', async () => {
    const session = await book();
    await moveTo(session, 10);
    const teacher = await joined('teacher', session);
    const learner = await joined('learner', session);
    liveKit.enter(teacher.token); // The learner is still waiting outside.
    await send('learner', 'patch', `/sessions/${session}/cancel`).expect(200);

    await vi.waitFor(() => expect(liveKit.rooms.size).toBe(0));
    expect(liveKit.enter(teacher.token)).toBe(false);
    expect(liveKit.enter(learner.token)).toBe(false);
    await refused('teacher', session, 409, 'SESSION_NOT_SCHEDULED');
  });

  it('cancelling works while LiveKit is down; the room closes later', async () => {
    const session = await book();
    await moveTo(session, 10);
    const teacher = await joined('teacher', session);
    liveKit.enter(teacher.token);
    await checked();
    answer = async () => Promise.reject(new Error('no connection'));
    await send('learner', 'patch', `/sessions/${session}/cancel`).expect(200);
    await checked();
    expect(liveKit.inside(teacher.token)).toEqual([id.teacher]);

    answer = liveKit.fetch;
    await checked();
    expect(liveKit.rooms.size).toBe(0);
  });

  it('an accepted new time closes the room, a proposed one does not', async () => {
    const session = await book();
    await moveTo(session, 10);
    const { token: old } = await joined('teacher', session);
    liveKit.enter(old);
    await send('learner', 'patch', `/sessions/${session}/reschedule`, {
      startsAt: at((nextStart += 2)),
      durationMinutes: 60,
      timezone: 'Asia/Dhaka',
    }).expect(200);
    await checked();
    expect(liveKit.inside(old)).toEqual([id.teacher]);
    await send(
      'teacher',
      'patch',
      `/sessions/${session}/reschedule/accept`,
    ).expect(200);
    await vi.waitFor(() => expect(liveKit.rooms.size).toBe(0));
    expect(liveKit.enter(old)).toBe(false);
    await refused('teacher', session, 409, 'VIDEO_NOT_OPEN');
  });

  describe.skipIf(!LAUNCHED)('after a reported problem', () => {
    it('only a student who was in the room keeps access, until it closes', async () => {
      const session = await book();
      await moveTo(session, -5);
      const teacher = await joined('teacher', session);
      const learner = await joined('learner', session);
      liveKit.enter(teacher.token);
      await send('learner', 'patch', `/sessions/${session}/dispute`, {
        reason: 'A private reason',
      }).expect(200);
      await checked();

      expect(liveKit.inside(teacher.token)).toEqual([id.teacher]);
      expect(liveKit.enter(learner.token)).toBe(false);
      liveKit.leave(teacher.token);
      expect(liveKit.enter(teacher.token)).toBe(true);
      // The teacher closed the app and needs a new token.
      const again = await joined('teacher', session);
      expect(liveKit.enter(again.token)).toBe(true);
      expect((await read(again.token)).video?.room).toBe(
        (await read(teacher.token)).video?.room,
      );
      await refused('learner', session, 409, 'SESSION_DISPUTED');
      await refused('stranger', session, 404, 'SESSION_NOT_FOUND');
      expect(JSON.stringify([...liveKit.rooms])).not.toContain('private');

      // Closing changes nothing but the room: the dispute and credits stay.
      const state = async () => ({
        session: await prisma.learningSession.findUnique({
          where: { id: session },
          omit: { updatedAt: true, startsAt: true, endsAt: true },
        }),
        credits: await prisma.$queryRaw`
          SELECT * FROM credit_transactions ORDER BY id`,
      });
      const before = await state();
      await moveTo(session, -60 - 14);
      await checked();
      expect(liveKit.inside(teacher.token)).toEqual([id.teacher]);
      await moveTo(session, -60 - 15);
      await checked();
      expect(liveKit.rooms.size).toBe(0);
      await refused('teacher', session, 409, 'VIDEO_CLOSED');
      expect(await state()).toEqual(before);
      expect(before.session).toMatchObject({ status: 'SCHEDULED' });
      expect(before.session).toHaveProperty('disputedAt', expect.any(Date));
      await moveTo(session, -600);
    });
  });

  describe.skipIf(!RESOLUTION_LAUNCHED)('after a dispute decision', () => {
    const NOTE = 'The class did not take place as booked.';

    /** An administrator, signed in as "admin". */
    beforeAll(async () => {
      const email = `admin.${run}@e2e-video-${run}.example`;
      await prisma.user.create({
        data: {
          email,
          passwordHash: await hashPassword(PASSWORD),
          role: 'ADMIN',
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          universityId: id.university,
          profile: {
            create: { fullName: `admin ${run}`, displayName: `admin ${run}` },
          },
        },
      });
      const { body } = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200);
      token.admin = body.accessToken;
    });

    /** Both students in the room when the learner reports a problem. */
    async function disputedInRoom() {
      const session = await book();
      await moveTo(session, -5);
      const teacher = await joined('teacher', session);
      const learner = await joined('learner', session);
      liveKit.enter(teacher.token);
      liveKit.enter(learner.token);
      await send('learner', 'patch', `/sessions/${session}/dispute`, {
        reason: 'A private reason',
      }).expect(200);
      await checked();
      expect(liveKit.inside(teacher.token)).toHaveLength(2);
      return { session, teacher, learner };
    }

    const decide = (session: string, outcome: string) =>
      send('admin', 'post', `/admin/disputes/${session}/resolve`, {
        outcome,
        note: NOTE,
      }).expect(200);

    it('a refund cancels the session: the room closes and nobody can return', async () => {
      const { session, teacher, learner } = await disputedInRoom();
      await decide(session, 'LEARNER_REFUNDED');

      await vi.waitFor(() => expect(liveKit.rooms.size).toBe(0));
      expect(liveKit.enter(teacher.token)).toBe(false);
      expect(liveKit.enter(learner.token)).toBe(false);
      await refused('teacher', session, 409, 'SESSION_NOT_SCHEDULED');
      await refused('learner', session, 409, 'SESSION_NOT_SCHEDULED');
      expect(log.join('\n')).not.toContain(NOTE);
    });

    it('a completed decision gives no new tokens; the room closes at the usual time', async () => {
      const { session, teacher } = await disputedInRoom();
      await decide(session, 'TEACHER_PAID');
      await checked();
      // As for any disputed session: the room closes 15 minutes after the end.
      expect(liveKit.rooms.size).toBe(1);
      await refused('teacher', session, 409, 'SESSION_NOT_SCHEDULED');
      await moveTo(session, -60 - 15);
      await checked();
      expect(liveKit.rooms.size).toBe(0);
      expect(liveKit.enter(teacher.token)).toBe(false);
      await moveTo(session, -600);
    });
  });

  it('fails safely when LiveKit refuses the credentials; the rest keeps working', async () => {
    await withOpenSession(async (session) => {
      answer = async () =>
        Response.json(
          {
            code: 'unauthenticated',
            msg: `bad key ${LIVEKIT.LIVEKIT_API_KEY}`,
          },
          { status: 401 },
        );
      const body = await refused('learner', session, 503, 'VIDEO_UNAVAILABLE');
      expect(body.message).toBe('Video classes are not available right now.');
      expect(JSON.stringify(body)).not.toContain('e2e-');
      await request(app.getHttpServer())
        .get(`/api/v1/sessions/${session}`)
        .set('Authorization', `Bearer ${token.learner}`)
        .expect(200);
    });
  });

  it('is unavailable without LiveKit settings; the rest keeps working', async () => {
    await withOpenSession(async (session) => {
      const config = app.get(ConfigService);
      const get = config.get.bind(config) as (...args: unknown[]) => unknown;
      const spy = vi
        .spyOn(config, 'get')
        .mockImplementation((...args: unknown[]) =>
          String(args[0]).startsWith('LIVEKIT_') ? '' : get(...args),
        );
      try {
        await refused('learner', session, 503, 'VIDEO_UNAVAILABLE');
        expect(liveKit.calls).not.toContain('CreateRoom');
        await request(app.getHttpServer())
          .get('/api/v1/sessions')
          .set('Authorization', `Bearer ${token.learner}`)
          .expect(200);
      } finally {
        spy.mockRestore();
      }
      await joined('learner', session);
    });
  });

  it('never logs credentials or tokens', () => {
    const text = log.join('\n');
    expect(text).toContain('LiveKit is not available (HTTP 401)');
    expect(text).toContain('/video/join');
    expect(videoTokens.length).toBeGreaterThan(5);
    for (const secret of [...Object.values(LIVEKIT), ...videoTokens])
      expect(text.includes(secret)).toBe(false);
  });
});
