import { randomUUID } from 'node:crypto';
import { Get, type INestApplication, type LoggerService } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import { AdminController } from '../src/modules/admin/admin-controller.decorator.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  prepareTestDatabase,
  TEST_DATABASE_NAME,
} from './support/test-database.js';

/**
 * Admin web sign-in (decision N with N1-N2, approved 2026-12-11) and the
 * administrators' session lifetimes on every route, end to end: the real
 * application, real logins, real JWTs and cookies, on the isolated test
 * database. Lifetimes and roles are changed directly in PostgreSQL between
 * requests; nothing waits 8 hours.
 *
 * The admin route below is test-only (declared here, added to the testing
 * module); it never exists in the application.
 *
 * Isolation: this run's accounts have unique email addresses and are deleted
 * afterwards (with their sessions), together with this run's university.
 */

@AdminController('e2e-web-probe')
class AdminWebProbeController {
  @Get()
  ok() {
    return { admin: true };
  }
}

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const DOMAIN = `e2e-web-${run}.example`;
const DASHBOARD = 'http://localhost:3001';
const COOKIE = '__Secure-skillsphere_admin_refresh';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type Route = 'login' | 'refresh' | 'logout';

interface SetCookie {
  value: string;
  attributes: string[];
}

describe('Admin web sign-in (e2e, test database)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let savedDatabaseUrl: string | undefined;
  let savedCorsOrigins: string | undefined;
  let universityId = '';
  const userIds: string[] = [];
  /** Every token and cookie value this file sees, to check the logs. */
  const secrets = new Set<string>();
  const log: string[] = [];

  beforeAll(async () => {
    const { testUrl } = await prepareTestDatabase();
    savedDatabaseUrl = process.env.DATABASE_URL;
    savedCorsOrigins = process.env.CORS_ORIGINS;
    Object.assign(process.env, {
      DATABASE_URL: testUrl,
      MAIL_TRANSPORT: 'memory',
      // Independent of the value in .env.
      CORS_ORIGINS: `${DASHBOARD},https://admin.e2e.example`,
      THROTTLE_LIMIT: '100000',
      AUTH_THROTTLE_LIMIT: '100000',
      ACCOUNT_THROTTLE_LIMIT: '100000',
    });
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [AdminWebProbeController],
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

    universityId = (
      await prisma.university.create({
        data: {
          name: `E2E Web University ${run}`,
          slug: `e2e-web-university-${run}`,
          country: 'BD',
          domains: { create: { domain: DOMAIN, allowSubdomains: false } },
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (prisma) {
      // Only this run's data; deleting a user also deletes its sessions.
      await prisma.user.deleteMany({
        where: {
          OR: [
            { id: { in: userIds } },
            ...(universityId ? [{ universityId }] : []),
          ],
        },
      });
      if (universityId) {
        await prisma.university.delete({ where: { id: universityId } });
      }
    }
    await app?.close();
    if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDatabaseUrl;
    if (savedCorsOrigins === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = savedCorsOrigins;
  });

  // ─────────────────────────────── helpers ───────────────────────────────

  /** A new active, verified account with a unique email (not signed in). */
  async function account(role: 'STUDENT' | 'ADMIN') {
    const email = `${role.toLowerCase()}.${userIds.length}.${run}@${DOMAIN}`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hashPassword(PASSWORD),
        role,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        universityId: role === 'STUDENT' ? universityId : null,
        profile: {
          create: {
            fullName: `E2E Web ${role} ${run}`,
            displayName: `E2E Web ${role} ${run}`,
          },
        },
      },
    });
    userIds.push(user.id);
    return { id: user.id, email };
  }

  const server = () => app.getHttpServer();

  /** A request as the admin dashboard sends it. */
  const web = (route: Route, cookie?: string) => {
    const call = request(server())
      .post(`/api/v1/auth/web/${route}`)
      .set('Origin', DASHBOARD)
      .set('X-SkillSphere-Web', '1')
      .set('Sec-Fetch-Site', 'same-site');
    return cookie === undefined ? call : call.set('Cookie', cookie);
  };

  const cookieHeader = (value: string) => `${COOKIE}=${value}`;

  function refreshCookie(response: Response): SetCookie | undefined {
    const lines =
      (response.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
    const line = lines.find((l) => l.startsWith(`${COOKIE}=`));
    if (!line) return undefined;
    const [pair, ...attributes] = line.split(';').map((part) => part.trim());
    const value = pair.slice(COOKIE.length + 1);
    if (value) secrets.add(value);
    return { value, attributes };
  }

  const isCleared = (cookie: SetCookie | undefined) =>
    cookie !== undefined &&
    cookie.value === '' &&
    cookie.attributes.includes('Path=/api/v1/auth/web') &&
    cookie.attributes.some((a) => a.startsWith('Expires=Thu, 01 Jan 1970'));

  async function webLogin(email: string) {
    const response = await web('login')
      .send({ email, password: PASSWORD })
      .expect(200);
    secrets.add(response.body.accessToken);
    const cookie = refreshCookie(response);
    if (!cookie) throw new Error('no refresh cookie');
    return { response, body: response.body, cookie: cookie.value };
  }

  async function mobileLogin(email: string) {
    const { body } = await request(server())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    secrets.add(body.accessToken);
    secrets.add(body.refreshToken);
    return body as {
      accessToken: string;
      accessTokenExpiresIn: number;
      refreshToken: string;
      refreshTokenExpiresAt: string;
    };
  }

  const mobileRefresh = (refreshToken: string) =>
    request(server()).post('/api/v1/auth/refresh').send({ refreshToken });

  const jwt = (token: string) =>
    JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as {
      sub: string;
      sid: string;
      iat: number;
      exp: number;
    };

  const me = (accessToken: string) =>
    request(server())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);

  const probe = (accessToken: string) =>
    request(server())
      .get('/api/v1/admin/e2e-web-probe')
      .set('Authorization', `Bearer ${accessToken}`);

  /** Moves a whole session's start into the past (the test database only). */
  const startedAgo = (familyId: string, ms: number) =>
    prisma.refreshToken.updateMany({
      where: { familyId },
      data: { createdAt: new Date(Date.now() - ms) },
    });

  const sessionsOf = (userId: string) =>
    prisma.refreshToken.count({ where: { userId } });

  const near = (actual: number, expected: number, toleranceMs = 15_000) =>
    expect(Math.abs(actual - expected)).toBeLessThan(toleranceMs);

  // ─────────────────────────────── login ───────────────────────────────

  describe('login', () => {
    it('signs an admin in: access token in the body, refresh token only in a strict cookie', async () => {
      const admin = await account('ADMIN');
      const { response, body } = await webLogin(admin.email);

      expect(body).toMatchObject({
        tokenType: 'Bearer',
        accessTokenExpiresIn: 600,
        user: { id: admin.id, role: 'ADMIN' },
      });
      expect(body).not.toHaveProperty('refreshToken');
      expect(body).not.toHaveProperty('refreshTokenExpiresAt');
      near(Date.parse(body.sessionExpiresAt), Date.now() + 8 * HOUR);
      const claims = jwt(body.accessToken);
      expect(claims.exp - claims.iat).toBe(600);

      const cookie = refreshCookie(response)!;
      expect(cookie.value).toMatch(/^[A-Za-z0-9_-]{40,}$/);
      expect(cookie.attributes).toEqual(
        expect.arrayContaining([
          'Path=/api/v1/auth/web',
          'HttpOnly',
          'Secure',
          'SameSite=Strict',
        ]),
      );
      expect(cookie.attributes.some((a) => /^domain=/i.test(a))).toBe(false);
      const maxAge = Number(
        cookie.attributes.find((a) => a.startsWith('Max-Age='))!.slice(8),
      );
      expect(maxAge).toBeGreaterThan(8 * 3600 - 30);
      expect(maxAge).toBeLessThanOrEqual(8 * 3600);
      expect(response.headers['cache-control']).toBe('no-store');

      await probe(body.accessToken).expect(200, { admin: true });
    });

    it('refuses a student without creating a session or a cookie', async () => {
      const student = await account('STUDENT');
      const response = await web('login')
        .send({ email: student.email, password: PASSWORD })
        .expect(403);
      expect(response.body.code).toBe('ROLE_NOT_ALLOWED');
      expect(refreshCookie(response)).toBeUndefined();
      expect(await sessionsOf(student.id)).toBe(0);
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it('answers a wrong password exactly like the phone login', async () => {
      const admin = await account('ADMIN');
      const response = await web('login')
        .send({ email: admin.email, password: 'wrong-password-123' })
        .expect(401);
      expect(response.body.code).toBe('INVALID_CREDENTIALS');
      expect(refreshCookie(response)).toBeUndefined();
      expect(await sessionsOf(admin.id)).toBe(0);
    });

    it.each([
      ['SUSPENDED', 'ACCOUNT_SUSPENDED'],
      ['DEACTIVATED', 'ACCOUNT_DEACTIVATED'],
    ] as const)('refuses a %s admin', async (status, code) => {
      const admin = await account('ADMIN');
      await prisma.user.update({ where: { id: admin.id }, data: { status } });
      const response = await web('login')
        .send({ email: admin.email, password: PASSWORD })
        .expect(403);
      expect(response.body.code).toBe(code);
      expect(refreshCookie(response)).toBeUndefined();
      expect(await sessionsOf(admin.id)).toBe(0);
    });

    it('refuses an unverified admin', async () => {
      const admin = await account('ADMIN');
      await prisma.user.update({
        where: { id: admin.id },
        data: { emailVerifiedAt: null },
      });
      const { body } = await web('login')
        .send({ email: admin.email, password: PASSWORD })
        .expect(403);
      expect(body.code).toBe('EMAIL_NOT_VERIFIED');
      expect(await sessionsOf(admin.id)).toBe(0);
    });
  });

  // ─────────────────────────── Origin and header ───────────────────────────

  describe('only from the dashboard (all three routes)', () => {
    const routes: Route[] = ['login', 'refresh', 'logout'];
    const refusals: [string, Record<string, string | null>, string][] = [
      ['no Origin', { Origin: null }, 'ORIGIN_NOT_ALLOWED'],
      [
        'another site',
        { Origin: 'https://evil.example' },
        'ORIGIN_NOT_ALLOWED',
      ],
      [
        'a lookalike Origin',
        { Origin: 'http://localhost:3001.evil.test' },
        'ORIGIN_NOT_ALLOWED',
      ],
      ['Origin "null"', { Origin: 'null' }, 'ORIGIN_NOT_ALLOWED'],
      [
        'a cross-site fetch',
        { 'Sec-Fetch-Site': 'cross-site' },
        'ORIGIN_NOT_ALLOWED',
      ],
      [
        'no custom header',
        { 'X-SkillSphere-Web': null },
        'WEB_HEADER_REQUIRED',
      ],
      [
        'a wrong custom header',
        { 'X-SkillSphere-Web': '0' },
        'WEB_HEADER_REQUIRED',
      ],
    ];

    function send(
      route: Route,
      headers: Record<string, string | null>,
      cookie?: string,
    ) {
      let call = request(server()).post(`/api/v1/auth/web/${route}`);
      const all: Record<string, string | null> = {
        Origin: DASHBOARD,
        'X-SkillSphere-Web': '1',
        'Sec-Fetch-Site': 'same-site',
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      };
      for (const [name, value] of Object.entries(all)) {
        if (value !== null) call = call.set(name, value);
      }
      return call;
    }

    for (const route of routes) {
      it.each(refusals)(`${route}: refuses %s`, async (_, headers, code) => {
        const admin = await account('ADMIN');
        let cookie: string | undefined;
        let before = 0;
        if (route !== 'login') {
          cookie = cookieHeader((await webLogin(admin.email)).cookie);
          before = await prisma.refreshToken.count({
            where: { userId: admin.id, revokedAt: null },
          });
        }
        const response = await send(route, headers, cookie)
          .send(
            route === 'login' ? { email: admin.email, password: PASSWORD } : {},
          )
          .expect(403);
        expect(response.body.code).toBe(code);
        expect(response.headers['set-cookie']).toBeUndefined();
        expect(response.headers['cache-control']).toBe('no-store');
        // Nothing happened to any session.
        expect(
          await prisma.refreshToken.count({
            where: { userId: admin.id, revokedAt: null },
          }),
        ).toBe(before);
        if (route === 'login') expect(await sessionsOf(admin.id)).toBe(0);
      });
    }

    it('lets the dashboard’s browser send the custom header with the cookie (CORS preflight)', async () => {
      const response = await request(server())
        .options('/api/v1/auth/web/refresh')
        .set('Origin', DASHBOARD)
        .set('Access-Control-Request-Method', 'POST')
        .set(
          'Access-Control-Request-Headers',
          'x-skillsphere-web,content-type',
        );
      expect(response.status).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe(DASHBOARD);
      expect(response.headers['access-control-allow-credentials']).toBe('true');
      expect(response.headers['access-control-allow-headers']).toContain(
        'x-skillsphere-web',
      );
    });

    it('gives another site no CORS permission', async () => {
      const response = await request(server())
        .options('/api/v1/auth/web/refresh')
        .set('Origin', 'https://evil.example')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'x-skillsphere-web');
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  // ─────────────────────────────── refresh ───────────────────────────────

  describe('refresh', () => {
    it('rotates the cookie and returns a new 10-minute access token', async () => {
      const admin = await account('ADMIN');
      const login = await webLogin(admin.email);
      const response = await web('refresh', cookieHeader(login.cookie)).expect(
        200,
      );
      secrets.add(response.body.accessToken);
      const next = refreshCookie(response)!;
      expect(next.value).not.toBe(login.cookie);
      expect(next.attributes).toEqual(
        expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Strict']),
      );
      expect(response.body).toMatchObject({
        tokenType: 'Bearer',
        accessTokenExpiresIn: 600,
      });
      expect(response.body).not.toHaveProperty('refreshToken');
      // The end doesn't move.
      expect(response.body.sessionExpiresAt).toBe(login.body.sessionExpiresAt);
      expect(response.headers['cache-control']).toBe('no-store');
      await probe(response.body.accessToken).expect(200);
    });

    it('ends the whole session when a used cookie comes back (re-use)', async () => {
      const admin = await account('ADMIN');
      const login = await webLogin(admin.email);
      const rotated = await web('refresh', cookieHeader(login.cookie)).expect(
        200,
      );
      const newCookie = refreshCookie(rotated)!.value;

      const reused = await web('refresh', cookieHeader(login.cookie)).expect(
        401,
      );
      expect(reused.body.code).toBe('REFRESH_TOKEN_REUSED');
      expect(isCleared(refreshCookie(reused))).toBe(true);

      // The newer cookie and every access token of the session are dead too.
      const after = await web('refresh', cookieHeader(newCookie)).expect(401);
      expect(isCleared(refreshCookie(after))).toBe(true);
      const { body } = await me(rotated.body.accessToken).expect(401);
      expect(body.code).toBe('SESSION_REVOKED');
    });

    it('ends the session when two refreshes race (strict, no grace period)', async () => {
      const admin = await account('ADMIN');
      const login = await webLogin(admin.email);
      const [a, b] = await Promise.all([
        web('refresh', cookieHeader(login.cookie)),
        web('refresh', cookieHeader(login.cookie)),
      ]);
      // At most one wins; the other (or both, if the server saw them one
      // after the other) is treated as re-use and ends the session.
      expect([a.status, b.status]).toContain(401);
      expect([a.status, b.status].filter((s) => s === 200).length).toBeLessThan(
        2,
      );
      expect([a, b].some((r) => r.body.code === 'REFRESH_TOKEN_REUSED')).toBe(
        true,
      );
      for (const r of [a, b]) {
        if (r.status === 200) secrets.add(r.body.accessToken);
        refreshCookie(r);
      }
      const familyId = jwt(login.body.accessToken).sid;
      expect(
        await prisma.refreshToken.count({
          where: { familyId, revokedAt: null },
        }),
      ).toBe(0);
    });

    it('refuses a missing cookie and a planted duplicate, without touching the session', async () => {
      const admin = await account('ADMIN');
      const login = await webLogin(admin.email);

      const none = await web('refresh').expect(401);
      expect(none.body.code).toBe('INVALID_REFRESH_TOKEN');

      const planted = `${COOKIE}=${'A'.repeat(43)}; ${cookieHeader(login.cookie)}`;
      const duplicate = await web('refresh', planted).expect(401);
      expect(duplicate.body.code).toBe('INVALID_REFRESH_TOKEN');
      expect(isCleared(refreshCookie(duplicate))).toBe(true);

      // The real cookie still works: nothing was rotated or revoked.
      const response = await web('refresh', cookieHeader(login.cookie)).expect(
        200,
      );
      secrets.add(response.body.accessToken);
      refreshCookie(response);
    });

    it('refuses an unknown cookie', async () => {
      const { body } = await web(
        'refresh',
        cookieHeader('B'.repeat(43)),
      ).expect(401);
      expect(body.code).toBe('INVALID_REFRESH_TOKEN');
    });

    it('ends the session of an admin whose role was removed', async () => {
      const admin = await account('ADMIN');
      const login = await webLogin(admin.email);
      await prisma.user.update({
        where: { id: admin.id },
        data: { role: 'STUDENT' },
      });

      const response = await web('refresh', cookieHeader(login.cookie)).expect(
        403,
      );
      expect(response.body.code).toBe('ROLE_NOT_ALLOWED');
      expect(isCleared(refreshCookie(response))).toBe(true);
      const familyId = jwt(login.body.accessToken).sid;
      const tokens = await prisma.refreshToken.findMany({
        where: { familyId },
      });
      expect(tokens.map((t) => t.revokedReason)).toEqual(['LOGOUT']);
      expect((await me(login.body.accessToken).expect(401)).body.code).toBe(
        'SESSION_REVOKED',
      );
    });

    it('refuses a student’s phone refresh token sent as the cookie, and ends that session', async () => {
      const student = await account('STUDENT');
      const phone = await mobileLogin(student.email);
      const response = await web(
        'refresh',
        cookieHeader(phone.refreshToken),
      ).expect(403);
      expect(response.body.code).toBe('ROLE_NOT_ALLOWED');
      expect(refreshCookie(response)?.value).toBe('');
      await mobileRefresh(phone.refreshToken).expect(401);
    });

    it.each([
      ['suspended', { status: 'SUSPENDED' as const }],
      ['deactivated', { status: 'DEACTIVATED' as const }],
      ['no longer verified', { emailVerifiedAt: null }],
    ])(
      'refuses an admin who is %s, and their access token too',
      async (_, data) => {
        const admin = await account('ADMIN');
        const login = await webLogin(admin.email);
        await prisma.user.update({ where: { id: admin.id }, data });

        const response = await web(
          'refresh',
          cookieHeader(login.cookie),
        ).expect(401);
        expect(response.body.code).toBe('INVALID_REFRESH_TOKEN');
        expect(isCleared(refreshCookie(response))).toBe(true);
        expect((await me(login.body.accessToken).expect(401)).body.code).toBe(
          'SESSION_REVOKED',
        );
      },
    );
  });

  // ─────────────────────────── the 8-hour end ───────────────────────────

  describe('fixed 8-hour end for every admin session', () => {
    it('keeps the end when refreshing later, and shortens the last access token', async () => {
      const admin = await account('ADMIN');
      const login = await webLogin(admin.email);
      const familyId = jwt(login.body.accessToken).sid;

      await startedAgo(familyId, 7 * HOUR);
      const at7 = await web('refresh', cookieHeader(login.cookie)).expect(200);
      secrets.add(at7.body.accessToken);
      near(Date.parse(at7.body.sessionExpiresAt), Date.now() + HOUR);
      const cookie7 = refreshCookie(at7)!;
      const maxAge = Number(
        cookie7.attributes.find((a) => a.startsWith('Max-Age='))!.slice(8),
      );
      expect(Math.abs(maxAge - 3600)).toBeLessThan(15);
      expect(at7.body.accessTokenExpiresIn).toBe(600);

      await startedAgo(familyId, 8 * HOUR - 5 * 60_000);
      const last = await web('refresh', cookieHeader(cookie7.value)).expect(
        200,
      );
      secrets.add(last.body.accessToken);
      refreshCookie(last);
      expect(last.body.accessTokenExpiresIn).toBeGreaterThan(280);
      expect(last.body.accessTokenExpiresIn).toBeLessThanOrEqual(300);
    });

    it('signs a web session out after 8 hours, access token included', async () => {
      const admin = await account('ADMIN');
      const login = await webLogin(admin.email);
      const familyId = jwt(login.body.accessToken).sid;
      await probe(login.body.accessToken).expect(200);

      await startedAgo(familyId, 8 * HOUR + 60_000);
      const response = await web('refresh', cookieHeader(login.cookie)).expect(
        401,
      );
      expect(response.body.code).toBe('INVALID_REFRESH_TOKEN');
      expect(isCleared(refreshCookie(response))).toBe(true);
      expect((await probe(login.body.accessToken).expect(401)).body.code).toBe(
        'SESSION_REVOKED',
      );
    });

    it('gives an admin the same limits through the phone routes', async () => {
      const admin = await account('ADMIN');
      const phone = await mobileLogin(admin.email);
      expect(phone.accessTokenExpiresIn).toBe(600);
      const claims = jwt(phone.accessToken);
      expect(claims.exp - claims.iat).toBe(600);
      near(Date.parse(phone.refreshTokenExpiresAt), Date.now() + 8 * HOUR);

      // Refreshing on the phone route doesn't move the end.
      const { body } = await mobileRefresh(phone.refreshToken).expect(200);
      secrets.add(body.accessToken);
      secrets.add(body.refreshToken);
      expect(body.refreshTokenExpiresAt).toBe(phone.refreshTokenExpiresAt);
      expect(body.accessTokenExpiresIn).toBe(600);
    });

    it('doesn’t let the phone refresh route extend an admin session past 8 hours', async () => {
      const admin = await account('ADMIN');
      const login = await webLogin(admin.email);
      const familyId = jwt(login.body.accessToken).sid;
      await startedAgo(familyId, 8 * HOUR + 60_000);

      // The cookie's token sent to the phone route instead.
      const { body } = await mobileRefresh(login.cookie).expect(401);
      expect(body.code).toBe('INVALID_REFRESH_TOKEN');
      await probe(login.body.accessToken).expect(401);
    });

    it('ends an older admin session (started as a student, 30-day token) at 8 hours too', async () => {
      const user = await account('STUDENT');
      const phone = await mobileLogin(user.email);
      near(Date.parse(phone.refreshTokenExpiresAt), Date.now() + 30 * DAY);
      await prisma.user.update({
        where: { id: user.id },
        data: { role: 'ADMIN' },
      });
      const familyId = jwt(phone.accessToken).sid;

      // Under 8 hours: renewed, but now with the admin limits.
      const renewed = await mobileRefresh(phone.refreshToken).expect(200);
      secrets.add(renewed.body.accessToken);
      secrets.add(renewed.body.refreshToken);
      const first = await prisma.refreshToken.findFirstOrThrow({
        where: { familyId },
        orderBy: { createdAt: 'asc' },
      });
      expect(renewed.body.accessTokenExpiresIn).toBe(600);
      expect(Date.parse(renewed.body.refreshTokenExpiresAt)).toBe(
        first.createdAt.getTime() + 8 * HOUR,
      );

      // Over 8 hours: refused, although that token was issued for 30 days.
      await startedAgo(familyId, 9 * HOUR);
      await mobileRefresh(renewed.body.refreshToken).expect(401);
      await me(renewed.body.accessToken).expect(401);
    });
  });

  // ─────────────────────────────── logout ───────────────────────────────

  describe('logout', () => {
    it('ends the session on the server and clears the cookie', async () => {
      const admin = await account('ADMIN');
      const login = await webLogin(admin.email);
      await probe(login.body.accessToken).expect(200);

      const response = await web('logout', cookieHeader(login.cookie)).expect(
        204,
      );
      expect(isCleared(refreshCookie(response))).toBe(true);
      expect(response.headers['cache-control']).toBe('no-store');

      const familyId = jwt(login.body.accessToken).sid;
      expect(
        await prisma.refreshToken.count({
          where: { familyId, revokedAt: null },
        }),
      ).toBe(0);
      expect((await probe(login.body.accessToken).expect(401)).body.code).toBe(
        'SESSION_REVOKED',
      );
      const again = await web('refresh', cookieHeader(login.cookie)).expect(
        401,
      );
      expect(again.body.code).toBe('INVALID_REFRESH_TOKEN');
    });

    it('answers without a cookie and clears it anyway', async () => {
      const response = await web('logout').expect(204);
      expect(isCleared(refreshCookie(response))).toBe(true);
    });
  });

  // ─────────────────────────── students unchanged ───────────────────────────

  describe('students on the phone routes (unchanged)', () => {
    it('keep 15-minute access tokens and a sliding 30-day refresh token, without cookies', async () => {
      const student = await account('STUDENT');
      const loginResponse = await request(server())
        .post('/api/v1/auth/login')
        .send({ email: student.email, password: PASSWORD })
        .expect(200);
      const phone = loginResponse.body;
      secrets.add(phone.accessToken);
      secrets.add(phone.refreshToken);
      expect(loginResponse.headers['set-cookie']).toBeUndefined();
      expect(phone).toHaveProperty('refreshToken');
      expect(phone.accessTokenExpiresIn).toBe(900);
      const claims = jwt(phone.accessToken);
      expect(claims.exp - claims.iat).toBe(900);
      near(Date.parse(phone.refreshTokenExpiresAt), Date.now() + 30 * DAY);

      // No fixed end: a session started 9 hours ago still slides.
      await startedAgo(claims.sid, 9 * HOUR);
      const refreshed = await mobileRefresh(phone.refreshToken).expect(200);
      secrets.add(refreshed.body.accessToken);
      secrets.add(refreshed.body.refreshToken);
      expect(refreshed.headers['set-cookie']).toBeUndefined();
      expect(refreshed.body.accessTokenExpiresIn).toBe(900);
      near(
        Date.parse(refreshed.body.refreshTokenExpiresAt),
        Date.now() + 30 * DAY,
      );
      await me(refreshed.body.accessToken).expect(200);

      // Phone logout unchanged.
      await request(server())
        .post('/api/v1/auth/logout')
        .send({ refreshToken: refreshed.body.refreshToken })
        .expect(204);
      await me(refreshed.body.accessToken).expect(401);
    });
  });

  // ─────────────────────────────── logs ───────────────────────────────

  it('never writes a token or cookie value to the logs', () => {
    expect(secrets.size).toBeGreaterThan(20);
    const text = log.join('\n');
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).not.toContain(`${COOKIE}=`);
    expect(text).not.toMatch(/Bearer\s+ey/);
    // The refusals that are logged name ids only.
    expect(text).toContain('Admin web session ended');
  });
});
