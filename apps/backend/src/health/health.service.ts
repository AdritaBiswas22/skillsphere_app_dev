import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  DatabaseHealthDto,
  HealthResponseDto,
} from './dto/health-response.dto.js';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async check(): Promise<HealthResponseDto> {
    const database = await this.checkDatabase();
    return {
      status: database.status === 'up' ? 'ok' : 'error',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      environment: this.config.get('NODE_ENV', { infer: true }),
      database,
    };
  }

  /**
   * Runs `SELECT 1` against PostgreSQL. Gives up after HEALTH_DB_TIMEOUT_MS so
   * a hanging database cannot make the health endpoint hang too.
   * The real error is logged on the server but never sent to the client.
   */
  private async checkDatabase(): Promise<DatabaseHealthDto> {
    const timeoutMs = this.config.get('HEALTH_DB_TIMEOUT_MS', { infer: true });
    const started = performance.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`timed out after ${timeoutMs} ms`)),
            timeoutMs,
          );
        }),
      ]);
      return {
        status: 'up',
        latencyMs: Math.round(performance.now() - started),
      };
    } catch (error) {
      this.logger.warn(
        `Database health check failed: ${(error as Error).message}`,
      );
      return { status: 'down', latencyMs: null };
    } finally {
      clearTimeout(timer);
    }
  }
}
