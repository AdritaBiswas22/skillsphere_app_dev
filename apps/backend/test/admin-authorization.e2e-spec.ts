import { randomUUID } from 'node:crypto';
import { Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { hashPassword } from '../src/common/security/password-hash.js';
import { AdminController } from '../src/modules/admin/admin-controller.decorator.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  prepareTestDatabase,
  TEST_DATABASE_NAME,
} from './support/test-database.js';

/**
 * Admin authorization end-to-end: the real application (all modules and global
 * guards), real logins and JWTs, on the isolated test database. Roles and
 * statuses are changed directly in PostgreSQL between requests, so the tests
 * prove that every request reads the current role from the database.
 *
 * The admin route below is test-only: it is declared in this file and added to
 * the testing module, so it never exists in the application (and `test/` is
 * not part of the production build).
 *
 * Isolation: this run's accounts have unique email addresses and are deleted
 * afterwards, together with this run's fictional university.
 */

@AdminController('e2e-probe')
class AdminProbeController {
  @Get()
  ok() {
    return { admin: true };
  }
}

const run = randomUUID().slice(0, 8);
const PASSWORD = 'blue-river-lantern-42';
const DOMAIN = `e2e-admin-${run}.example`;

describe('Admin authorization (e2e, test database)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let savedDatabaseUrl: string | undefined;
  let universityId = '';
  const userIds: string[] = [];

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
      controllers: [AdminProbeController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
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
          name: `E2E Admin University ${run}`,
          slug: `e2e-admin-university-${run}`,
          country: 'BD',
          domains: { create: { domain: DOMAIN, allowSubdomains: false } },
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (prisma) {
      // Only this run's data. Deleting a user also deletes its profile,
      // sessions and email tokens.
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
  });

  /** A new active, verified account with a unique email, signed in. */
  async function signedIn(role: 'STUDENT' | 'ADMIN') {
    const email = `${role.toLowerCase()}.${userIds.length}.${run}@${DOMAIN}`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hashPassword(PASSWORD),
        role,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        // Students belong to a university; platform admins don't.
        universityId: role === 'STUDENT' ? universityId : null,
        profile: {
          create: {
            fullName: `E2E ${role} ${run}`,
            displayName: `E2E ${role} ${run}`,
          },
        },
      },
    });
    userIds.push(user.id);
    const { body } = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return { id: user.id, token: body.accessToken as string };
  }

  const probe = (token?: string) => {
    const call = request(app.getHttpServer()).get('/api/v1/admin/e2e-probe');
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  const setInDatabase = (
    id: string,
    data: {
      role?: 'STUDENT' | 'ADMIN';
      status?: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
    },
  ) => prisma.user.update({ where: { id }, data });

  it('refuses a signed-out request with 401', async () => {
    const { body } = await probe().expect(401);
    expect(body.code).toBe('AUTH_REQUIRED');
  });

  it('refuses a student with 403 ROLE_NOT_ALLOWED', async () => {
    const student = await signedIn('STUDENT');
    const { body } = await probe(student.token).expect(403);
    expect(body).toMatchObject({ statusCode: 403, code: 'ROLE_NOT_ALLOWED' });
    expect(body).not.toHaveProperty('admin');
  });

  it('lets an admin in', async () => {
    const admin = await signedIn('ADMIN');
    await probe(admin.token).expect(200, { admin: true });
  });

  it('follows the role stored in the database on the next request, with the same token', async () => {
    const user = await signedIn('STUDENT');
    await probe(user.token).expect(403);

    await setInDatabase(user.id, { role: 'ADMIN' });
    await probe(user.token).expect(200);

    await setInDatabase(user.id, { role: 'STUDENT' });
    await probe(user.token).expect(403);
  });

  it.each(['SUSPENDED', 'DEACTIVATED'] as const)(
    'refuses an admin who is %s',
    async (status) => {
      const admin = await signedIn('ADMIN');
      await probe(admin.token).expect(200);
      await setInDatabase(admin.id, { status });
      const { body } = await probe(admin.token).expect(401);
      expect(body.code).toBe('SESSION_REVOKED');
    },
  );

  it('refuses an admin token after logging out everywhere', async () => {
    const admin = await signedIn('ADMIN');
    await probe(admin.token).expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect((response) => expect([200, 204]).toContain(response.status));
    const { body } = await probe(admin.token).expect(401);
    expect(body.code).toBe('SESSION_REVOKED');
  });

  describe('registration', () => {
    const form = (email: string) => ({
      email,
      fullName: 'New Student',
      password: PASSWORD,
      confirmPassword: PASSWORD,
    });

    it.each([
      ['role', { role: 'ADMIN' }],
      ['status', { status: 'ACTIVE' }],
      ['emailVerifiedAt', { emailVerifiedAt: new Date().toISOString() }],
    ])(
      'refuses an extra "%s" field and creates no account',
      async (field, extra) => {
        const email = `extra-${field}.${run}@${DOMAIN}`.toLowerCase();
        const { body } = await request(app.getHttpServer())
          .post('/api/v1/auth/register')
          .send({ ...form(email), ...extra })
          .expect(400);
        expect(JSON.stringify(body)).toContain('should not exist');
        expect(await prisma.user.count({ where: { email } })).toBe(0);
      },
    );

    it('creates a student, never an admin, from the normal fields', async () => {
      const email = `normal.${run}@${DOMAIN}`;
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send(form(email))
        .expect(202);
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      expect(user).toMatchObject({
        role: 'STUDENT',
        status: 'PENDING_VERIFICATION',
        emailVerifiedAt: null,
        universityId,
      });
    });
  });
});
