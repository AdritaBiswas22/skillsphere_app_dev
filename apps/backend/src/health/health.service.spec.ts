import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { HealthService } from './health.service.js';

/** Builds a HealthService with a fake database whose `SELECT 1` we control. */
async function createService(
  queryRaw: () => Promise<unknown>,
  timeoutMs = 3000,
) {
  const moduleRef = await Test.createTestingModule({
    providers: [
      HealthService,
      { provide: PrismaService, useValue: { $queryRaw: vi.fn(queryRaw) } },
      {
        provide: ConfigService,
        useValue: {
          get: (key: string) =>
            ({ NODE_ENV: 'test', HEALTH_DB_TIMEOUT_MS: timeoutMs })[key],
        },
      },
    ],
  }).compile();
  return moduleRef.get(HealthService);
}

describe('HealthService', () => {
  it('reports ok when the database answers', async () => {
    const service = await createService(() =>
      Promise.resolve([{ '?column?': 1 }]),
    );

    const result = await service.check();

    expect(result.status).toBe('ok');
    expect(result.environment).toBe('test');
    expect(result.database.status).toBe('up');
    expect(result.database.latencyMs).toBeGreaterThanOrEqual(0);
    expect(new Date(result.timestamp).toString()).not.toBe('Invalid Date');
  });

  it('reports error when the database query fails', async () => {
    const service = await createService(() =>
      Promise.reject(new Error('connection refused')),
    );

    const result = await service.check();

    expect(result.status).toBe('error');
    expect(result.database).toEqual({ status: 'down', latencyMs: null });
  });

  it('reports error when the database hangs longer than the timeout', async () => {
    const service = await createService(() => new Promise(() => {}), 50);

    const started = Date.now();
    const result = await service.check();

    expect(result.database.status).toBe('down');
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
