import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import type { Env } from '../config/env.validation.js';

/**
 * The single, app-wide database client.
 *
 * - Extends the generated PrismaClient, so services can write
 *   `this.prisma.user.findMany()` once models exist (Phase 2).
 * - Uses the official PostgreSQL driver adapter (required by Prisma 7).
 * - One instance = one connection pool, shared by the whole app.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService<Env, true>) {
    const adapter = new PrismaPg({
      connectionString: config.get('DATABASE_URL', { infer: true }),
    });
    super({ adapter });
  }

  /**
   * Try to connect at startup. If the database is unreachable we only log a
   * warning: the API keeps running so /health can report the outage.
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.$connect();
      await this.$queryRaw`SELECT 1`;
      this.logger.log('Connected to PostgreSQL');
    } catch (error) {
      this.logger.warn(
        `PostgreSQL is not reachable at startup: ${(error as Error).message}`,
      );
    }
  }

  /** Close the connection pool when the app shuts down. */
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
