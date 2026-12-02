import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { UTC_TIMESTAMPS_MIGRATION } from '../src/prisma/pg-adapter.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  prepareTestDatabase,
  TEST_DATABASE_NAME,
  testDatabaseClient,
} from './support/test-database.js';

/**
 * Time zones end-to-end: every instant the API writes must be stored as that
 * same instant in PostgreSQL (checked with PostgreSQL's own UTC formatting),
 * read back unchanged, and agree with database-generated time (now()).
 *
 * Runs against the isolated database skillsphere_test (fictional data only).
 */

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

type Json = Record<string, any>;

/** A future day at 10:00 UTC (= 16:00 in Dhaka), `days` from now. */
function futureAt10Utc(days: number): Date {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(10, 0, 0, 0);
  return d;
}
/** The same instant written with Dhaka's +06:00 offset, e.g. 2026-12-21T16:00:00+06:00. */
function asDhakaOffset(instant: Date): string {
  const local = new Date(instant.getTime() + 6 * 3_600_000);
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:00+06:00`
  );
}

describe('Time zones (e2e, isolated test database)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let config: ConfigService;
  let testUrl = '';
  let savedDatabaseUrl: string | undefined;
  let universityId = '';
  let skillId = '';
  const users: Record<string, { id: string; email: string; token: string }> =
    {};

  const api = () => request(app.getHttpServer());
  const as = (who: string) => {
    const auth = `Bearer ${users[who].token}`;
    return {
      get: (url: string) => api().get(url).set('Authorization', auth),
      post: (url: string, body: Json = {}) =>
        api().post(url).send(body).set('Authorization', auth),
      patch: (url: string, body: Json = {}) =>
        api().patch(url).send(body).set('Authorization', auth),
    };
  };

  /** PostgreSQL's own rendering of a stored instant, in UTC and in Dhaka wall time. */
  async function stored(table: string, column: string, id: string, key = 'id') {
    if (![table, column, key].every((s) => /^[a-z_]+$/.test(s)))
      throw new Error('bad identifier');
    const [row] = await prisma.$queryRawUnsafe<
      { utc: string; dhaka: string; behind_now_ms: number }[]
    >(
      `SELECT to_char("${column}" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS utc,
              to_char("${column}" AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI:SS.MS') AS dhaka,
              (extract(epoch FROM (now() - "${column}")) * 1000)::float8 AS behind_now_ms
         FROM "${table}" WHERE "${key}" = $1::uuid`,
      id,
    );
    return row;
  }

  async function student(key: string, teaches = false) {
    const user = await prisma.user.create({
      data: {
        email: `${key.toLowerCase()}.${run}@e2e-tz-${run}.example`,
        passwordHash: await hashPassword(PASSWORD),
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        universityId,
        profile: {
          create: {
            fullName: `Legal ${key} ${run}`,
            displayName: `${key} ${run}`,
          },
        },
        ...(teaches
          ? {
              skills: {
                create: [{ skillId, type: 'TEACH', level: 'ADVANCED' }],
              },
            }
          : {}),
      },
    });
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    users[key] = {
      id: user.id,
      email: user.email,
      token: res.body.accessToken,
    };
  }

  beforeAll(async () => {
    testUrl = (await prepareTestDatabase()).testUrl;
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
    await app.init(); // runs the startup time-zone guard
    prisma = app.get(PrismaService);
    config = app.get(ConfigService);
    const [{ db }] = await prisma.$queryRaw<
      { db: string }[]
    >`SELECT current_database() AS db`;
    if (db !== TEST_DATABASE_NAME)
      throw new Error(`connected to ${db}, not the test database`);

    universityId = (
      await prisma.university.create({
        data: {
          name: `E2E TZ University ${run}`,
          slug: `e2e-tz-university-${run}`,
          country: 'BD',
        },
      })
    ).id;
    const categoryId = (
      await prisma.skillCategory.create({
        data: { name: `E2E TZ Category ${run}`, slug: `e2e-tz-cat-${run}` },
      })
    ).id;
    skillId = (
      await prisma.skill.create({
        data: {
          name: `E2E${run} TZ Skill`,
          slug: `e2e-tz-skill-${run}`,
          categoryId,
        },
      })
    ).id;
    await student('Lena');
    await student('Tom', true);
    await student('Otto');
    await student('Una'); // never linked to anyone
  });

  afterAll(async () => {
    await app?.close();
    if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDatabaseUrl;
  });

  // ─────────────────────────────── connections ───────────────────────────────

  describe('every connection runs in UTC', () => {
    it('the running API (e2e connection), after passing the startup guard', async () => {
      const [row] = await prisma.$queryRaw<{ tz: string; applied: boolean }[]>`
        SELECT current_setting('TimeZone') AS tz,
               EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = ${UTC_TIMESTAMPS_MIGRATION}
                         AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied`;
      expect(row).toEqual({ tz: 'UTC', applied: true });
    });

    it('test-helper connections, including newly created pooled connections and reconnects', async () => {
      const client: PrismaClient = testDatabaseClient(testUrl);
      try {
        const rows = await Promise.all(
          Array.from(
            { length: 6 },
            () =>
              client.$queryRaw<{ pid: number; tz: string }[]>`
              SELECT pg_backend_pid() AS pid, current_setting('TimeZone') AS tz, (SELECT 1 FROM pg_sleep(0.2)) AS slept`,
          ),
        );
        const sessions = rows.map(([r]) => r);
        expect(new Set(sessions.map((s) => s.pid)).size).toBeGreaterThan(1); // really several connections
        expect(sessions.every((s) => s.tz === 'UTC')).toBe(true);
        await client.$disconnect();
        const [again] = await client.$queryRaw<
          { tz: string }[]
        >`SELECT current_setting('TimeZone') AS tz`;
        expect(again.tz).toBe('UTC');
      } finally {
        await client.$disconnect();
      }
    });

    it('the seed script stores correct instants (its rows are not older than their table)', () => {
      execSync('npx prisma db seed', {
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: testUrl },
        stdio: 'pipe',
      });
      return prisma.$queryRaw<
        { before_table: number; future: number; seeded: number }[]
      >`
        SELECT count(*) FILTER (WHERE u.created_at < m.finished_at)::int AS before_table,
               count(*) FILTER (WHERE u.created_at > now() + interval '1 minute')::int AS future,
               count(*)::int AS seeded
          FROM universities u, _prisma_migrations m
         WHERE u.slug IN ('northbridge-university', 'eastlake-institute-of-technology')
           AND m.migration_name = '20261130205243_init_core_schema'`.then(
        ([r]) => {
          expect(r.seeded).toBe(2);
          expect(r.before_table).toBe(0);
          expect(r.future).toBe(0);
        },
      );
    }, 120_000);
  });

  // ─────────────────────────────── raw instants ───────────────────────────────

  describe('instants round-trip exactly', () => {
    it('stores a known UTC instant (with milliseconds) as that instant and reads it back', async () => {
      const instant = new Date('2026-06-15T09:30:00.123Z');
      const row = await prisma.skillCategory.create({
        data: {
          name: `TZ known ${run}`,
          slug: `tz-known-${run}`,
          createdAt: instant,
          updatedAt: instant,
        },
      });
      expect(
        await stored('skill_categories', 'created_at', row.id),
      ).toMatchObject({
        utc: '2026-06-15T09:30:00.123Z',
        dhaka: '2026-06-15 15:30:00.123',
      });
      const back = await prisma.skillCategory.findUniqueOrThrow({
        where: { id: row.id },
      });
      expect(back.createdAt.toISOString()).toBe('2026-06-15T09:30:00.123Z');
    });

    it('agrees with PostgreSQL now() (database clock = application clock)', async () => {
      const [{ now }] = await prisma.$queryRaw<
        { now: Date }[]
      >`SELECT now() AS now`;
      expect(Math.abs(now.getTime() - Date.now())).toBeLessThan(5_000);
      const row = await prisma.skillCategory.create({
        data: { name: `TZ now ${run}`, slug: `tz-now-${run}` },
      });
      expect(
        Math.abs(
          (await stored('skill_categories', 'created_at', row.id))
            .behind_now_ms,
        ),
      ).toBeLessThan(5_000);
    });

    it('reads database-generated column defaults correctly', async () => {
      await prisma.$executeRaw`
        INSERT INTO skill_categories (id, name, slug, updated_at)
        VALUES (gen_random_uuid(), ${`TZ default ${run}`}, ${`tz-default-${run}`}, now())`;
      const row = await prisma.skillCategory.findUniqueOrThrow({
        where: { slug: `tz-default-${run}` },
      });
      expect(Math.abs(row.createdAt.getTime() - Date.now())).toBeLessThan(
        5_000,
      );
    });

    it('passes Date parameters of raw queries as the same instant', async () => {
      const instant = new Date('2026-12-31T23:59:59.999Z');
      const [r] = await prisma.$queryRaw<{ utc: string }[]>`
        SELECT to_char((${instant}::timestamptz) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS utc`;
      expect(r.utc).toBe('2026-12-31T23:59:59.999Z');
    });
  });

  // ─────────────────────────────── authentication tokens ───────────────────────────────

  it('stores refresh-token creation and expiry as real instants', async () => {
    const token = await prisma.refreshToken.findFirstOrThrow({
      where: { userId: users.Lena.id },
      orderBy: { createdAt: 'desc' },
    });
    const days = config.get<number>('REFRESH_TOKEN_TTL_DAYS') as number;
    const created = await stored('refresh_tokens', 'created_at', token.id);
    const expires = await stored('refresh_tokens', 'expires_at', token.id);
    expect(Math.abs(created.behind_now_ms)).toBeLessThan(60_000);
    expect(Math.abs(-expires.behind_now_ms - days * DAY)).toBeLessThan(60_000);
  });

  it('stores one-time (password reset) token expiry as a real instant', async () => {
    await api()
      .post('/api/v1/auth/forgot-password')
      .send({ email: users.Otto.email })
      .expect(202);
    const token = await prisma.oneTimeToken.findFirstOrThrow({
      where: { userId: users.Otto.id, purpose: 'PASSWORD_RESET' },
      orderBy: { createdAt: 'desc' },
    });
    const minutes = config.get<number>('PASSWORD_RESET_TTL_MINUTES') as number;
    expect(
      Math.abs(
        (await stored('one_time_tokens', 'created_at', token.id)).behind_now_ms,
      ),
    ).toBeLessThan(60_000);
    const expires = await stored('one_time_tokens', 'expires_at', token.id);
    expect(Math.abs(-expires.behind_now_ms - minutes * 60_000)).toBeLessThan(
      60_000,
    );
  });

  // ─────────────────────────────── booking ───────────────────────────────

  describe('learning requests and sessions', () => {
    const start = futureAt10Utc(20); // 10:00 UTC = 16:00 Dhaka
    let requestId = '';
    let sessionId = '';
    const newStart = futureAt10Utc(21);
    newStart.setUTCHours(3, 15); // 03:15 UTC = 09:15 Dhaka

    it('keeps the instant of a time sent with a +06:00 offset (and the agreed zone)', async () => {
      const res = await as('Lena')
        .post('/api/v1/learning-requests', {
          recipientId: users.Tom.id,
          skillId,
          startsAt: asDhakaOffset(start),
          durationMinutes: 60,
          timezone: 'Asia/Dhaka',
        })
        .expect(201);
      requestId = res.body.id;
      expect(res.body.proposedStartsAt).toBe(start.toISOString());
      expect(res.body.timezone).toBe('Asia/Dhaka');
      const db = await stored(
        'learning_requests',
        'proposed_starts_at',
        requestId,
      );
      expect(db.utc).toBe(start.toISOString());
      expect(db.dhaka.slice(11, 16)).toBe('16:00');
      expect(
        Math.abs(
          (await stored('learning_requests', 'created_at', requestId))
            .behind_now_ms,
        ),
      ).toBeLessThan(10_000);
      // Shown in Dhaka local time, as the app does for a phone set to Asia/Dhaka.
      const shown = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Dhaka',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(res.body.proposedStartsAt));
      expect(shown).toBe('16:00');
    });

    it('keeps the instant of a time sent with Z, and books the session at it', async () => {
      const accepted = await as('Tom')
        .patch(`/api/v1/learning-requests/${requestId}/accept`)
        .expect(200);
      sessionId = accepted.body.session.id;
      expect(accepted.body.session.startsAt).toBe(start.toISOString());
      expect(
        (await stored('learning_sessions', 'starts_at', sessionId)).utc,
      ).toBe(start.toISOString());
      expect(
        (await stored('learning_sessions', 'ends_at', sessionId)).utc,
      ).toBe(new Date(start.getTime() + 3_600_000).toISOString());
      expect(
        Math.abs(
          (await stored('learning_requests', 'responded_at', requestId))
            .behind_now_ms,
        ),
      ).toBeLessThan(10_000);
    });

    it('reschedules to exactly the proposed instant', async () => {
      const proposed = await as('Lena')
        .patch(`/api/v1/sessions/${sessionId}/reschedule`, {
          startsAt: asDhakaOffset(newStart),
          durationMinutes: 45,
          timezone: 'Asia/Dhaka',
        })
        .expect(200);
      expect(proposed.body.proposal.startsAt).toBe(newStart.toISOString());
      expect(
        (await stored('learning_sessions', 'proposed_starts_at', sessionId))
          .utc,
      ).toBe(newStart.toISOString());
      const done = await as('Tom')
        .patch(`/api/v1/sessions/${sessionId}/reschedule/accept`)
        .expect(200);
      expect(done.body.startsAt).toBe(newStart.toISOString());
      const db = await stored('learning_sessions', 'starts_at', sessionId);
      expect(db).toMatchObject({ utc: newStart.toISOString() });
      expect(db.dhaka.slice(11, 16)).toBe('09:15');
    });

    it('still refuses overlapping sessions (same instants in API and trigger)', async () => {
      const overlapping = await as('Otto')
        .post('/api/v1/learning-requests', {
          recipientId: users.Tom.id,
          skillId,
          startsAt: new Date(newStart.getTime() + 15 * 60_000).toISOString(),
          durationMinutes: 60,
          timezone: 'UTC',
        })
        .expect(201);
      const res = await as('Tom')
        .patch(`/api/v1/learning-requests/${overlapping.body.id}/accept`)
        .expect(409);
      expect(res.body.code).toBe('SESSION_CONFLICT');
    });

    it('agrees with the database on whether a request has expired', async () => {
      const make = (requester: string, startsAt: Date) =>
        prisma.learningRequest.create({
          data: {
            requesterId: users[requester].id,
            recipientId: users.Otto.id,
            skillId,
            proposedStartsAt: startsAt,
            proposedEndsAt: new Date(startsAt.getTime() + 3_600_000),
            timezone: 'Asia/Dhaka',
          },
        });
      const expired = await make('Tom', new Date(Date.now() - 30 * 60_000));
      const soon = await make('Lena', new Date(Date.now() + 2 * 60 * 60_000));
      const [db] = await prisma.$queryRaw<
        { past_started: boolean; soon_started: boolean }[]
      >`
        SELECT (SELECT proposed_starts_at <= now() FROM learning_requests WHERE id = ${expired.id}::uuid) AS past_started,
               (SELECT proposed_starts_at <= now() FROM learning_requests WHERE id = ${soon.id}::uuid) AS soon_started`;
      expect(db).toEqual({ past_started: true, soon_started: false });
      const view = await as('Otto')
        .get(`/api/v1/learning-requests/${soon.id}`)
        .expect(200);
      expect(view.body).toMatchObject({ isExpired: false, canAccept: true });
      const expiredView = await as('Otto')
        .get(`/api/v1/learning-requests/${expired.id}`)
        .expect(200);
      expect(expiredView.body).toMatchObject({
        isExpired: true,
        canAccept: false,
      });
    });
  });

  // ─────────────────────────────── chat ───────────────────────────────

  describe('chat', () => {
    it('stamps messages with the real time and keeps sequence numbers ordered', async () => {
      const conv = (
        await as('Lena')
          .post('/api/v1/conversations', { participantId: users.Tom.id })
          .expect(200)
      ).body as Json;
      const sent: Json[] = [];
      for (const [who, text] of [
        ['Lena', 'first'],
        ['Tom', 'second'],
        ['Lena', 'third'],
      ]) {
        const res = await as(who)
          .post(`/api/v1/conversations/${conv.id}/messages`, {
            body: text,
            clientMessageId: randomUUID(),
          })
          .expect(201);
        sent.push(res.body.message);
      }
      expect(sent.map((m) => m.seq)).toEqual([1, 2, 3]);
      const rows = await prisma.$queryRaw<
        { seq: number; utc: string; behind_ms: number }[]
      >`
        SELECT seq, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS utc,
               (extract(epoch FROM (now() - created_at)) * 1000)::float8 AS behind_ms
          FROM messages WHERE conversation_id = ${conv.id}::uuid ORDER BY seq`;
      expect(rows.map((r) => r.utc)).toEqual(sent.map((m) => m.createdAt)); // API instant = stored instant
      expect(rows.every((r) => Math.abs(r.behind_ms) < 10_000)).toBe(true);
      expect(rows.map((r) => r.utc).toSorted()).toEqual(rows.map((r) => r.utc)); // time order = seq order
      const [c] = await prisma.$queryRaw<{ last: string }[]>`
        SELECT to_char(last_message_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last
          FROM conversations WHERE id = ${conv.id}::uuid`;
      expect(c.last).toBe(sent[2].createdAt);
    });

    it('keeps the chat eligibility rule (unlinked students cannot start a chat)', async () => {
      const unlinked = await as('Lena')
        .post('/api/v1/conversations', { participantId: users.Una.id })
        .expect(403);
      expect(unlinked.body.code).toBe('CHAT_NOT_ALLOWED');
      const unknown = await as('Tom')
        .post('/api/v1/conversations', { participantId: randomUUID() })
        .expect(403);
      expect(unknown.body.code).toBe('CHAT_NOT_ALLOWED');
    });
  });
});
