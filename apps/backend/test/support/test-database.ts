import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPgAdapter } from '../../src/prisma/pg-adapter.js';

/**
 * A separate local database for tests whose data can't be cleaned up
 * (chat messages are append-only, so their senders can never be deleted)
 * and for tests that need real COMMITs from several connections.
 *
 * Same server and credentials as DATABASE_URL, different database name.
 * It is created on first use and brought up to date with
 * `prisma migrate deploy` (only the committed migrations, never a reset).
 * skillsphere_dev is only used to run CREATE DATABASE.
 *
 * To run the suites on other databases, set E2E_TEST_DATABASE (a name) and
 * E2E_DEVELOPMENT_DATABASE_URL (used instead of the DATABASE_URL in .env).
 */
export const TEST_DATABASE_NAME =
  process.env.E2E_TEST_DATABASE ?? 'skillsphere_test';

const BACKEND_DIR = fileURLToPath(new URL('../../', import.meta.url));

export function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.slice(1));
}

/** The development DATABASE_URL from apps/backend/.env (never printed). */
export function developmentDatabaseUrl(): string {
  const override = process.env.E2E_DEVELOPMENT_DATABASE_URL;
  if (override) return override;
  let fromFile: string | undefined;
  try {
    fromFile = parse(readFileSync(`${BACKEND_DIR}.env`)).DATABASE_URL;
  } catch {
    fromFile = undefined;
  }
  const url = fromFile ?? process.env.DATABASE_URL;
  if (!url)
    throw new Error('DATABASE_URL is not configured (apps/backend/.env)');
  return url;
}

export function toTestDatabaseUrl(developmentUrl: string): string {
  if (databaseName(developmentUrl) === TEST_DATABASE_NAME) {
    throw new Error('DATABASE_URL already points at the test database');
  }
  const url = new URL(developmentUrl);
  url.pathname = `/${TEST_DATABASE_NAME}`;
  return url.toString();
}

export function testDatabaseClient(url: string): PrismaClient {
  if (databaseName(url) !== TEST_DATABASE_NAME) {
    throw new Error(
      `Refusing to open ${databaseName(url)} as the test database`,
    );
  }
  return new PrismaClient({ adapter: createPgAdapter(url) });
}

/** Creates skillsphere_test if needed and applies pending migrations to it. */
export async function prepareTestDatabase(): Promise<{
  developmentUrl: string;
  testUrl: string;
}> {
  const developmentUrl = developmentDatabaseUrl();
  const testUrl = toTestDatabaseUrl(developmentUrl);

  const admin = new PrismaClient({
    adapter: createPgAdapter(developmentUrl),
  });
  try {
    const [row] = await admin.$queryRaw<{ found: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${TEST_DATABASE_NAME}) AS found`;
    if (!row?.found) {
      // Fixed identifier (no input), so the unsafe variant is safe here.
      await admin.$executeRawUnsafe(`CREATE DATABASE "${TEST_DATABASE_NAME}"`);
    }
  } finally {
    await admin.$disconnect();
  }

  execSync('npx prisma migrate deploy', {
    cwd: BACKEND_DIR,
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'pipe',
  });
  return { developmentUrl, testUrl };
}
