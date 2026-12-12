import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { SessionsService } from './sessions.service.js';

const EVERY_MS = 10 * 60_000;

/**
 * Looks for sessions to complete when the backend starts, and every 10 minutes.
 * It needs no Redis and remembers nothing: what is due is always read from the
 * database, so a restart or a long break only makes it later.
 */
@Injectable()
export class AutoCompletion implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AutoCompletion.name);
  private timer?: NodeJS.Timeout;
  private running: Promise<void> = Promise.resolve();

  constructor(private readonly sessions: SessionsService) {}

  onApplicationBootstrap(): void {
    this.run();
    this.timer = setInterval(() => this.run(), EVERY_MS);
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  /** One after the other, never two at once. */
  private run(): void {
    this.running = this.running
      .then(() => this.sessions.completeDue())
      .catch((error) =>
        this.logger.error('Automatic completion failed', error),
      );
  }
}
