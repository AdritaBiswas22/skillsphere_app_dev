import {
  Body,
  Controller,
  Get,
  HttpCode,
  type INestApplication,
  Ip,
  Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { configureApp } from './app.setup.js';
import { type Env, validateEnv } from './config/env.validation.js';
import { buildThrottlers, RateLimit } from './modules/auth/rate-limit.js';

@Controller('probe')
class ProbeController {
  @Get('ip')
  ip(@Ip() ip: string) {
    return { ip };
  }

  @RateLimit('auth', 'account')
  @Post('login')
  @HttpCode(200)
  login(@Body() body: Record<string, unknown>) {
    return { received: Boolean(body) };
  }
}

/** The real HTTP setup and rate limits, with a small controller and no database. */
describe('client address and rate limits behind proxies', () => {
  let app: INestApplication<App>;

  async function start(hops?: string) {
    const env = validateEnv({
      DATABASE_URL: 'postgresql://localhost/unit-test-proxy',
      JWT_ACCESS_SECRET: 'test-only-secret-that-is-long-enough-123456',
      SWAGGER_ENABLED: 'false',
      ...(hops === undefined ? {} : { TRUST_PROXY_HOPS: hops }),
    });
    const get = <K extends keyof Env>(key: K) => env[key];
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot({ throttlers: buildThrottlers(get) })],
      controllers: [ProbeController],
      providers: [
        { provide: ConfigService, useValue: { get } },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  }

  afterEach(() => app?.close());

  const ipFor = async (forwarded?: string) => {
    const call = request(app.getHttpServer()).get('/api/v1/probe/ip');
    if (forwarded !== undefined) void call.set('X-Forwarded-For', forwarded);
    const address = ((await call.expect(200)).body as { ip: string }).ip;
    return address.replace('::ffff:', '');
  };

  let attempts = 0;
  /** A sign-in attempt, each with a new email so only the per-IP limit counts. */
  const attempt = async (
    forwarded?: string,
    email = `u${attempts++}@x.example`,
  ) => {
    const call = request(app.getHttpServer()).post('/api/v1/probe/login');
    if (forwarded !== undefined) void call.set('X-Forwarded-For', forwarded);
    return (await call.send({ email })).status;
  };
  const times = async (count: number, next: (i: number) => Promise<number>) => {
    const statuses: number[] = [];
    for (let i = 0; i < count; i++) statuses.push(await next(i));
    return statuses;
  };
  const TEN_THEN_BLOCKED = [...Array<number>(10).fill(200), 429];

  describe('without a proxy (local development, the default)', () => {
    it('uses the address of the connection and ignores forwarded headers', async () => {
      await start();
      expect(await ipFor()).toMatch(/^(127\.0\.0\.1|::1)$/);
      expect(await ipFor('203.0.113.7')).toMatch(/^(127\.0\.0\.1|::1)$/);
      const spoofed = await request(app.getHttpServer())
        .get('/api/v1/probe/ip')
        .set('X-Real-IP', '203.0.113.7')
        .set('CF-Connecting-IP', '203.0.113.7')
        .set('True-Client-IP', '203.0.113.7')
        .set('Forwarded', 'for=203.0.113.7');
      expect(JSON.stringify(spoofed.body)).not.toContain('203.0.113.7');
    });

    it('can not be bypassed with a new forged address each time', async () => {
      await start();
      expect(await times(11, (i) => attempt(`198.51.100.${i}`))).toEqual(
        TEN_THEN_BLOCKED,
      );
    });
  });

  describe('behind one proxy', () => {
    beforeEach(() => start('1'));

    it('uses the address the proxy added', async () => {
      expect(await ipFor('203.0.113.7')).toBe('203.0.113.7');
      expect(await ipFor('2001:db8::7')).toBe('2001:db8::7');
    });

    it('ignores every address the client wrote before it', async () => {
      expect(await ipFor('1.1.1.1, 203.0.113.7')).toBe('203.0.113.7');
      expect(await ipFor('127.0.0.1, 10.0.0.1, 1.1.1.1, 203.0.113.7')).toBe(
        '203.0.113.7',
      );
    });

    it('falls back to the connection without the header', async () => {
      expect(await ipFor()).toMatch(/^(127\.0\.0\.1|::1)$/);
    });

    it('limits a client that forges a new address for every attempt', async () => {
      expect(
        await times(11, (i) => attempt(`198.51.100.${i}, 203.0.113.7`)),
      ).toEqual(TEN_THEN_BLOCKED);
    });

    it('gives different clients their own limit', async () => {
      expect(await times(11, () => attempt('203.0.113.7'))).toEqual(
        TEN_THEN_BLOCKED,
      );
      expect(await attempt('203.0.113.8')).toBe(200);
      expect(await attempt('203.0.113.7')).toBe(429);
    });

    it('can not make another client lose its limit', async () => {
      await times(11, () => attempt('203.0.113.8, 203.0.113.7'));
      expect(await attempt('203.0.113.8')).toBe(200);
    });

    it('still limits attempts on one account from many clients', async () => {
      expect(
        await times(6, (i) =>
          attempt(`203.0.113.${i}`, i % 2 ? 'A@x.example' : ' a@x.example'),
        ),
      ).toEqual([200, 200, 200, 200, 200, 429]);
    });
  });

  it('behind two proxies, uses the second address from the end', async () => {
    await start('2');
    expect(await ipFor('203.0.113.7, 172.70.0.1')).toBe('203.0.113.7');
    expect(await ipFor('1.1.1.1, 203.0.113.7, 172.70.0.1')).toBe('203.0.113.7');
    expect(
      await times(11, (i) =>
        attempt(`198.51.100.${i}, 203.0.113.7, 172.70.0.${i}`),
      ),
    ).toEqual(TEN_THEN_BLOCKED);
  });
});
