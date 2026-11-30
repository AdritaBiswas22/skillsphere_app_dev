import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * End-to-end tests: boot the real application (real config from .env, real
 * PostgreSQL connection) and send real HTTP requests to it.
 */
describe('SkillSphere API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /api/v1/health', () => {
    it('returns 200 with API status and a live database connection', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(200);

      expect(res.body).toMatchObject({
        status: 'ok',
        environment: expect.any(String),
        uptimeSeconds: expect.any(Number),
        database: { status: 'up', latencyMs: expect.any(Number) },
      });
      expect(Date.parse(res.body.timestamp)).not.toBeNaN();
    });

    it('sends security headers (helmet)', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/health');

      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('allows the admin dashboard origin via CORS', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/health')
        .set('Origin', 'http://localhost:3001');

      expect(res.headers['access-control-allow-origin']).toBe(
        'http://localhost:3001',
      );
    });

    it('does not allow unknown browser origins', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/health')
        .set('Origin', 'http://evil.example');

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('routing and errors', () => {
    it('only serves routes under the /api/v1 prefix', async () => {
      await request(app.getHttpServer()).get('/health').expect(404);
    });

    it('returns unknown routes in the standard error format', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/does-not-exist')
        .expect(404);

      expect(res.body).toMatchObject({
        statusCode: 404,
        error: expect.any(String),
        message: expect.any(String),
        path: '/api/v1/does-not-exist',
      });
      expect(Date.parse(res.body.timestamp)).not.toBeNaN();
    });
  });

  describe('Swagger documentation', () => {
    it('serves the Swagger UI at /api/docs', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/docs')
        .redirects(1)
        .expect(200);

      expect(res.headers['content-type']).toContain('text/html');
      expect(res.text).toContain('SkillSphere API Docs');
    });

    it('serves the OpenAPI spec including the health endpoint', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/docs-json')
        .expect(200);

      expect(res.body.info.title).toBe('SkillSphere API');
      expect(res.body.paths).toHaveProperty('/api/v1/health');
    });
  });
});

describe('SkillSphere API (e2e) - database unavailable', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    // Replace the real database with one that always fails, to simulate an outage.
    const brokenPrisma = {
      $queryRaw: () => Promise.reject(new Error('simulated outage')),
      onModuleInit: async () => {},
      onModuleDestroy: async () => {},
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(brokenPrisma)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 503 and reports the database as down', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(503);

    expect(res.body).toMatchObject({
      status: 'error',
      database: { status: 'down', latencyMs: null },
    });
  });
});
