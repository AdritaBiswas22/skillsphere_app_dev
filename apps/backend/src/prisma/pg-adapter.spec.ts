import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  createPgAdapter,
  DATABASE_SESSION_TIME_ZONE,
  UTC_SESSION_OPTIONS,
  UTC_TIMESTAMPS_MIGRATION,
} from './pg-adapter.js';
import { assertDatabaseTimeIsUtc } from './prisma.service.js';

const URL_WITH_SECRET =
  'postgresql://app:s3cret-password@localhost:5432/app_db';

describe('createPgAdapter', () => {
  it('asks PostgreSQL for a UTC session on every connection of the pool', () => {
    const adapter = createPgAdapter(URL_WITH_SECRET) as unknown as {
      config: { connectionString: string; options: string };
    };
    expect(adapter.config.options).toBe('-c TimeZone=UTC');
    expect(adapter.config.connectionString).toBe(URL_WITH_SECRET);
    expect(UTC_SESSION_OPTIONS).toBe(
      `-c TimeZone=${DATABASE_SESSION_TIME_ZONE}`,
    );
  });

  it('is the only place that creates a driver adapter or raw pg connection', () => {
    // API, seed, tests and e2e helpers must all go through createPgAdapter(),
    // otherwise a connection would silently use the server's time zone.
    const root = process.cwd();
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (['node_modules', 'generated', 'dist', 'coverage'].includes(name))
          continue;
        if (statSync(full).isDirectory()) walk(full);
        else if (
          /\.(ts|mts|js|mjs)$/.test(name) &&
          !name.endsWith('.spec.ts')
        ) {
          const text = readFileSync(full, 'utf8');
          const rel = path.relative(root, full).split(path.sep).join('/');
          if (rel === 'src/prisma/pg-adapter.ts') continue;
          if (/new PrismaPg\(|new (pg\.)?(Client|Pool)\(/.test(text))
            offenders.push(rel);
        }
      }
    };
    for (const dir of ['src', 'prisma', 'test']) walk(path.join(root, dir));
    expect(offenders).toEqual([]);
  });
});

describe('assertDatabaseTimeIsUtc (startup guard)', () => {
  function fakeDb(
    timeZone: string,
    migration: 'applied' | 'missing' | 'no-table',
  ) {
    const $queryRaw = vi.fn((strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes("current_setting('TimeZone')")) {
        return Promise.resolve([
          { timeZone, hasMigrationTable: migration !== 'no-table' },
        ]);
      }
      return Promise.resolve([{ applied: migration === 'applied' }]);
    });
    return { $queryRaw } as never;
  }

  it('passes for a UTC session on a converted database', async () => {
    await expect(
      assertDatabaseTimeIsUtc(fakeDb('UTC', 'applied')),
    ).resolves.toBeUndefined();
  });

  it('fails startup when the session is not UTC, with a clear explanation', async () => {
    await expect(
      assertDatabaseTimeIsUtc(fakeDb('Asia/Dhaka', 'applied')),
    ).rejects.toThrow(
      /session time zone is "Asia\/Dhaka", expected "UTC".*createPgAdapter/,
    );
  });

  it('fails startup when the UTC data migration is not applied', async () => {
    await expect(
      assertDatabaseTimeIsUtc(fakeDb('UTC', 'missing')),
    ).rejects.toThrow(new RegExp(`${UTC_TIMESTAMPS_MIGRATION} is not applied`));
    await expect(
      assertDatabaseTimeIsUtc(fakeDb('UTC', 'no-table')),
    ).rejects.toThrow(/not applied/);
  });

  it('never puts connection details in its messages', async () => {
    for (const db of [
      fakeDb('Asia/Dhaka', 'applied'),
      fakeDb('UTC', 'missing'),
    ]) {
      const error = await assertDatabaseTimeIsUtc(db).catch((e: Error) => e);
      expect(String(error)).not.toMatch(/postgresql:\/\/|s3cret|password/i);
    }
  });
});
