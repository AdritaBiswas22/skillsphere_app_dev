import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';

/**
 * Rate limiting, with deliberately low limits:
 *  - per email (ACCOUNT): 2 requests per endpoint per 15 minutes
 *  - per IP (AUTH):       5 requests per endpoint per minute
 * Only unknown, fictional emails are used, so nothing is written to the database.
 */
describe('Auth rate limiting (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const email = (label: string) => `${label}-${run}@nowhere-${run}.example`;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    Object.assign(process.env, {
      MAIL_TRANSPORT: 'memory',
      THROTTLE_LIMIT: '100000',
      AUTH_THROTTLE_LIMIT: '5',
      AUTH_THROTTLE_TTL_MS: '60000',
      ACCOUNT_THROTTLE_LIMIT: '2',
      ACCOUNT_THROTTLE_TTL_MS: '900000',
    });
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('limits login attempts per email, without affecting other emails', async () => {
    const target = email('victim');
    const attempt = (address: string) =>
      api()
        .post('/api/v1/auth/login')
        .send({ email: address, password: 'guess-password-1' });

    expect((await attempt(target)).status).toBe(401);
    expect((await attempt(target)).status).toBe(401);
    const blocked = await attempt(target);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({
      statusCode: 429,
      error: 'Too Many Requests',
      code: 'RATE_LIMITED',
    });

    // A different email from the same IP is still allowed (per-email limit).
    expect((await attempt(email('someone-else'))).status).toBe(401);
  });

  it('limits requests per IP on an auth endpoint, even with different emails', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await api()
        .post('/api/v1/auth/forgot-password')
        .send({ email: email(`user${i}`) });
      statuses.push(res.status);
    }

    expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
  });

  it('does not rate-limit the health endpoint', async () => {
    for (let i = 0; i < 8; i++) {
      await api().get('/api/v1/health').expect(200);
    }
  });
});
