import {
  type INestApplication,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { configureApp } from '../../../app.setup.js';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter.js';
import { generateSecureToken } from '../../../common/security/tokens.js';
import { type Env, validateEnv } from '../../../config/env.validation.js';
import { AuthController } from '../auth.controller.js';
import { AuthService } from '../auth.service.js';
import { ADMIN_REFRESH_COOKIE } from './refresh-cookie.js';
import { noStore, WebAuthController } from './web-auth.controller.js';
import { WebRequestGuard } from './web-request.guard.js';

/** The online dashboard: its own address, forwarding /api/v1 to this server. */
const DASHBOARD = 'https://dashboard.example.edu';

const env = validateEnv({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://localhost/unit-test-web-auth',
  JWT_ACCESS_SECRET: 'test-only-secret-that-is-long-enough-123456',
  SWAGGER_ENABLED: 'false',
  CORS_ORIGINS: DASHBOARD,
});

const tokens = () => ({
  tokenType: 'Bearer' as const,
  accessToken: 'access-token',
  accessTokenExpiresIn: 600,
  refreshToken: generateSecureToken(),
  refreshTokenExpiresAt: new Date(Date.now() + 8 * 3_600_000),
  user: { id: 'u1' },
});
const auth = {
  webLogin: vi.fn(),
  webRefresh: vi.fn(),
  login: vi.fn(),
  refresh: vi.fn(),
  logout: vi.fn(),
};

@Module({
  controllers: [AuthController, WebAuthController],
  providers: [
    WebRequestGuard,
    { provide: AuthService, useValue: auth },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    {
      provide: ConfigService,
      useValue: { get: <K extends keyof Env>(key: K) => env[key] },
    },
  ],
})
class WebAuthTestModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(noStore).forRoutes(WebAuthController);
  }
}

/** The real sign-in controllers and Origin check over HTTP; only AuthService is fake. */
describe('web sign-in as forwarded by the online dashboard', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [WebAuthTestModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    vi.resetAllMocks();
    auth.webLogin.mockImplementation(async () => tokens());
    auth.webRefresh.mockImplementation(async () => tokens());
    auth.login.mockImplementation(async () => tokens());
  });

  const post = (path: string, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .post(`/api/v1/auth/${path}`)
      .set({
        Origin: DASHBOARD,
        'Sec-Fetch-Site': 'same-origin',
        'X-SkillSphere-Web': '1',
        ...headers,
      });
  const login = { email: 'ada@northbridge.example', password: 'password-123' };
  const cookies = (headers: Record<string, unknown>) =>
    (headers['set-cookie'] ?? []) as string[];

  /** Exactly the approved attributes (decision N1). */
  const expectCookie = (line: string) => {
    const [pair, ...attributes] = line.split('; ');
    expect(pair.startsWith(`${ADMIN_REFRESH_COOKIE}=`)).toBe(true);
    const names = attributes.filter((a) => !/^(Max-Age|Expires)=/.test(a));
    expect(names.sort()).toEqual([
      'HttpOnly',
      'Path=/api/v1/auth/web',
      'SameSite=Strict',
      'Secure',
    ]);
  };

  it('signs in, refreshes and signs out with the same cookie rules', async () => {
    const signedIn = await post('web/login').send(login).expect(200);
    const [cookie] = cookies(signedIn.headers);
    expectCookie(cookie);
    expect(cookie).toContain('Max-Age=28800');
    expect(signedIn.headers['cache-control']).toBe('no-store');
    expect(signedIn.body).not.toHaveProperty('refreshToken');

    const sent = cookie.split(';')[0];
    const refreshed = await post('web/refresh', { Cookie: sent }).expect(200);
    expect(auth.webRefresh).toHaveBeenCalledWith(
      sent.split('=')[1],
      expect.anything(),
    );
    expectCookie(cookies(refreshed.headers)[0]);
    expect(refreshed.body).not.toHaveProperty('refreshToken');

    const signedOut = await post('web/logout', { Cookie: sent }).expect(204);
    expect(auth.logout).toHaveBeenCalledWith(sent.split('=')[1]);
    expectCookie(cookies(signedOut.headers)[0]);
  });

  it('refuses wrong origins and a missing dashboard header before any check', async () => {
    const refused: [Record<string, string>, string][] = [
      [{ Origin: 'https://evil.example' }, 'ORIGIN_NOT_ALLOWED'],
      [{ Origin: `${DASHBOARD}.evil.example` }, 'ORIGIN_NOT_ALLOWED'],
      [{ Origin: 'null' }, 'ORIGIN_NOT_ALLOWED'],
      [{ Origin: '' }, 'ORIGIN_NOT_ALLOWED'],
      [{ 'Sec-Fetch-Site': 'cross-site' }, 'ORIGIN_NOT_ALLOWED'],
      [{ 'X-SkillSphere-Web': '' }, 'WEB_HEADER_REQUIRED'],
    ];
    for (const [headers, code] of refused) {
      const response = await post('web/login', headers).send(login).expect(403);
      expect(response.body).toMatchObject({ code });
      expect(cookies(response.headers)).toEqual([]);
    }
    expect(auth.webLogin).not.toHaveBeenCalled();
  });

  it('clears the cookie when a used refresh token comes back', async () => {
    auth.webRefresh.mockRejectedValue(
      new UnauthorizedException({ code: 'REFRESH_TOKEN_REUSED' }),
    );
    const response = await post('web/refresh', {
      Cookie: `${ADMIN_REFRESH_COOKIE}=${generateSecureToken()}`,
    }).expect(401);
    expect(response.body).toMatchObject({ code: 'REFRESH_TOKEN_REUSED' });
    expect(cookies(response.headers)[0]).toContain(`${ADMIN_REFRESH_COOKIE}=;`);
  });

  it('leaves student sign-in as it is: tokens in the body, no cookie, no web header', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send(login)
      .expect(200);
    expect(response.body).toHaveProperty('refreshToken');
    expect(cookies(response.headers)).toEqual([]);
    expect(auth.webLogin).not.toHaveBeenCalled();
  });
});
