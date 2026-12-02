import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '../generated/prisma/client.js';
import type { Env } from '../config/env.validation.js';
import {
  createPgAdapter,
  DATABASE_SESSION_TIME_ZONE,
  UTC_TIMESTAMPS_MIGRATION,
} from './pg-adapter.js';

/** The minimal query surface the time check needs (lets unit tests pass a fake). */
interface RawQueryable {
  $queryRaw<T = unknown>(
    query: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T>;
}

/**
 * Startup guard: the connected session must really run in UTC, and the
 * database must already have been converted to UTC timestamps. Throws an
 * Error with a clear explanation (never including connection details).
 */
export async function assertDatabaseTimeIsUtc(db: RawQueryable): Promise<void> {
  const [session] = await db.$queryRaw<
    { timeZone: string; hasMigrationTable: boolean }[]
  >`SELECT current_setting('TimeZone') AS "timeZone",
           to_regclass('public._prisma_migrations') IS NOT NULL AS "hasMigrationTable"`;
  if (session?.timeZone !== DATABASE_SESSION_TIME_ZONE) {
    throw new Error(
      `Database session time zone is "${session?.timeZone}", expected "${DATABASE_SESSION_TIME_ZONE}". ` +
        'Every connection must be created with createPgAdapter() (src/prisma/pg-adapter.ts), ' +
        'and DATABASE_URL must not override the "options" connection parameter.',
    );
  }
  const [migration] = session.hasMigrationTable
    ? await db.$queryRaw<{ applied: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM _prisma_migrations
           WHERE migration_name = ${UTC_TIMESTAMPS_MIGRATION}
             AND finished_at IS NOT NULL AND rolled_back_at IS NULL
        ) AS applied`
    : [{ applied: false }];
  if (!migration?.applied) {
    throw new Error(
      `The database has not been converted to UTC timestamps yet (migration ${UTC_TIMESTAMPS_MIGRATION} is not applied). ` +
        'Apply it with "npm run prisma:deploy" (see docs/SETUP.md) before starting the API; ' +
        'until then existing times would be read 6 hours early.',
    );
  }
}

/**
 * The single, app-wide database client.
 *
 * - Extends the generated PrismaClient, so services can write
 *   `this.prisma.user.findMany()`.
 * - Uses the official PostgreSQL driver adapter (required by Prisma 7),
 *   created by createPgAdapter(): every connection runs in UTC.
 * - One instance = one connection pool, shared by the whole app.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService<Env, true>) {
    super({
      adapter: createPgAdapter(config.get('DATABASE_URL', { infer: true })),
    });
  }

  /**
   * Connect at startup. If the database is unreachable we only log a warning:
   * the API keeps running so /health can report the outage. If it IS reachable,
   * the time-zone guard must pass, otherwise startup fails.
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.$connect();
      await this.$queryRaw`SELECT 1`;
    } catch (error) {
      this.logger.warn(
        `PostgreSQL is not reachable at startup: ${(error as Error).message}`,
      );
      return;
    }
    await assertDatabaseTimeIsUtc(this);
    this.logger.log('Connected to PostgreSQL (session time zone UTC)');
  }

  /** Close the connection pool when the app shuts down. */
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
