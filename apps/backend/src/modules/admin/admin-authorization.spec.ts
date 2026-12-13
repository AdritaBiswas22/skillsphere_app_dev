import { Controller, Get, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { configureApp } from '../../app.setup.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import type { UserRole } from '../../generated/prisma/client.js';
import { AccessTokenService } from '../auth/access-token.service.js';
import { AuthController } from '../auth/auth.controller.js';
import { AuthService } from '../auth/auth.service.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { SessionService } from '../auth/session.service.js';
import { AdminController } from './admin-controller.decorator.js';
import { AdminModule } from './admin.module.js';

/**
 * Admin authorization over real HTTP, with the real JwtAuthGuard, RolesGuard,
 * token signing, validation pipe and error filter. Only the database lookup of
 * SessionService is replaced by an in-memory table that follows the same rule
 * (session not revoked, account ACTIVE and verified, role as stored), so no
 * database is used. The real query is covered by test/auth.e2e-spec.ts.
 */

// Test-only routes: they exist in this file, never in the application.
@AdminController('probe')
class AdminProbeController {
  @Get()
  ok() {
    return { admin: true };
  }
}

@Controller('admin/forgotten')
class ForgottenAdminController {
  // No @AdminController(): the /admin path must still require ADMIN.
  @Get()
  ok() {
    return { reached: true };
  }
}

@Controller('student-probe')
class StudentProbeController {
  @Get()
  ok() {
    return { student: true };
  }

  @Public()
  @Get('public')
  open() {
    return { public: true };
  }

  @Public()
  @Roles('ADMIN')
  @Get('misconfigured')
  misconfigured() {
    return { reached: true };
  }
}

const SECRET = 'unit-test-jwt-secret-that-is-long-enough-0123456789';

interface Account {
  role: UserRole;
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' | 'PENDING_VERIFICATION';
  verified: boolean;
  sessions: Set<string>;
}

/** What the database holds, as far as authentication reads it. */
const accounts = new Map<string, Account>();

const sessionLookup = {
  // Mirrors SessionService.findActiveSessionUser.
  findActiveSessionUser: async (userId: string, sessionId: string) => {
    const account = accounts.get(userId);
    if (!account?.sessions.has(sessionId)) return null;
    if (account.status !== 'ACTIVE' || !account.verified) return null;
    return { id: userId, role: account.role };
  },
};

const register = vi.fn(async (_dto: object) => ({
  message: 'Check your email.',
}));

let app: INestApplication<App>;
let tokens: AccessTokenService;

beforeAll(async () => {
  const settings: Record<string, unknown> = {
    JWT_ACCESS_TTL_SECONDS: 900,
    DATABASE_URL: 'postgresql://unused@localhost/skillsphere_unit',
    CORS_ORIGINS: [],
    SWAGGER_ENABLED: false,
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [
      AdminProbeController,
      ForgottenAdminController,
      StudentProbeController,
      AuthController,
    ],
    providers: [
      {
        provide: JwtService,
        useValue: new JwtService({
          secret: SECRET,
          signOptions: {
            algorithm: 'HS256',
            expiresIn: 900,
            issuer: 'skillsphere-api',
            audience: 'skillsphere-app',
          },
          verifyOptions: {
            algorithms: ['HS256'],
            issuer: 'skillsphere-api',
            audience: 'skillsphere-app',
          },
        }),
      },
      {
        provide: ConfigService,
        useValue: { get: (name: string) => settings[name] },
      },
      AccessTokenService,
      { provide: SessionService, useValue: sessionLookup },
      { provide: AuthService, useValue: { register } },
      JwtAuthGuard,
      // The same guards, in the same order, as AppModule.
      { provide: APP_GUARD, useExisting: JwtAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
    ],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  tokens = app.get(AccessTokenService);
});

afterAll(async () => {
  await app?.close();
});

beforeEach(() => {
  accounts.clear();
  register.mockClear();
});

/** A signed-in account; returns its access token. */
async function signedIn(
  id: string,
  role: UserRole,
  status: Account['status'] = 'ACTIVE',
  verified = true,
): Promise<string> {
  const sessionId = `${id}-session`;
  accounts.set(id, { role, status, verified, sessions: new Set([sessionId]) });
  return tokens.sign(id, sessionId);
}

const get = (path: string, token?: string) => {
  const call = request(app.getHttpServer()).get(`/api/v1${path}`);
  return token ? call.set('Authorization', `Bearer ${token}`) : call;
};

describe('ADMIN-only endpoints', () => {
  it('refuse a signed-out caller with the usual authentication answer', async () => {
    const { body } = await get('/admin/probe').expect(401);
    expect(body.code).toBe('AUTH_REQUIRED');
    const invalid = await get('/admin/probe', 'not-a-jwt').expect(401);
    expect(invalid.body.code).toBe('INVALID_ACCESS_TOKEN');
  });

  it('refuse a student', async () => {
    const token = await signedIn('student-1', 'STUDENT');
    const { body } = await get('/admin/probe', token).expect(403);
    expect(body).toMatchObject({
      statusCode: 403,
      code: 'ROLE_NOT_ALLOWED',
      message: 'You don’t have permission to do that.',
    });
    expect(JSON.stringify(body)).not.toContain('admin: true');
  });

  it('let an admin in', async () => {
    const token = await signedIn('admin-1', 'ADMIN');
    const { body } = await get('/admin/probe', token).expect(200);
    expect(body).toEqual({ admin: true });
  });

  it.each([
    ['suspended', 'SUSPENDED', true],
    ['deactivated', 'DEACTIVATED', true],
    ['unverified', 'PENDING_VERIFICATION', false],
  ] as const)('refuse a %s admin', async (_, status, verified) => {
    const token = await signedIn('admin-2', 'ADMIN', status, verified);
    const { body } = await get('/admin/probe', token).expect(401);
    expect(body.code).toBe('SESSION_REVOKED');
  });

  it('refuse an admin whose session was ended (logout)', async () => {
    const token = await signedIn('admin-3', 'ADMIN');
    accounts.get('admin-3')!.sessions.clear();
    await get('/admin/probe', token).expect(401);
  });

  it('follow a role change on the very next request, with the same token', async () => {
    const token = await signedIn('admin-4', 'ADMIN');
    await get('/admin/probe', token).expect(200);
    accounts.get('admin-4')!.role = 'STUDENT';
    await get('/admin/probe', token).expect(403);
    accounts.get('admin-4')!.role = 'ADMIN';
    await get('/admin/probe', token).expect(200);
  });

  it('cover every path under /admin, also without the decorator', async () => {
    const student = await signedIn('student-2', 'STUDENT');
    await get('/admin/forgotten', student).expect(403);
    await get('/admin/forgotten').expect(401);
    const admin = await signedIn('admin-5', 'ADMIN');
    await get('/admin/forgotten', admin).expect(200);
  });

  it('refuse an endpoint that is both public and role-limited', async () => {
    const admin = await signedIn('admin-6', 'ADMIN');
    await get('/student-probe/misconfigured', admin).expect(500);
    await get('/student-probe/misconfigured').expect(500);
  });
});

describe('Endpoints without a role', () => {
  it('stay open to every signed-in account, admins included', async () => {
    const student = await signedIn('student-3', 'STUDENT');
    await get('/student-probe', student).expect(200, { student: true });
    const admin = await signedIn('admin-7', 'ADMIN');
    await get('/student-probe', admin).expect(200);
  });

  it('keep the usual authentication rules', async () => {
    await get('/student-probe').expect(401);
    const suspended = await signedIn('student-4', 'STUDENT', 'SUSPENDED');
    await get('/student-probe', suspended).expect(401);
    await get('/student-probe/public').expect(200, { public: true });
  });
});

describe('Registration', () => {
  const valid = {
    email: 'new.student@university.example',
    fullName: 'New Student',
    password: 'blue-river-lantern-42',
    confirmPassword: 'blue-river-lantern-42',
  };

  it.each([
    ['role', { role: 'ADMIN' }],
    ['status', { status: 'ACTIVE' }],
    ['emailVerifiedAt', { emailVerifiedAt: '2026-01-01T00:00:00Z' }],
  ])('refuses an extra "%s" field', async (_, extra) => {
    const { body } = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ ...valid, ...extra })
      .expect(400);
    expect(JSON.stringify(body)).toContain('should not exist');
    expect(register).not.toHaveBeenCalled();
  });

  it('accepts the normal fields and passes on nothing else', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send(valid)
      .expect(202);
    expect(register).toHaveBeenCalledOnce();
    expect(Object.keys(register.mock.calls[0][0]).sort()).toEqual(
      Object.keys(valid).sort(),
    );
  });
});

describe('AdminModule', () => {
  it('only has controllers that require ADMIN', () => {
    const controllers =
      (Reflect.getMetadata('controllers', AdminModule) as object[]) ?? [];
    for (const controller of controllers) {
      expect(Reflect.getMetadata('skillsphere:roles', controller)).toEqual([
        'ADMIN',
      ]);
      expect(Reflect.getMetadata('path', controller)).toMatch(/^admin(\/|$)/);
    }
    // And the decorator does what the check expects.
    expect(
      Reflect.getMetadata('skillsphere:roles', AdminProbeController),
    ).toEqual(['ADMIN']);
    expect(Reflect.getMetadata('path', AdminProbeController)).toBe(
      'admin/probe',
    );
  });
});
