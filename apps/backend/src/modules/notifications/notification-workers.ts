import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  type ConnectionOptions,
  type Job,
  UnrecoverableError,
  Worker,
} from 'bullmq';
import { isPermanentFailure } from '../sessions/booking-db.js';
import {
  NotificationQueues,
  PUSH_QUEUE,
  type PushJob,
  REMINDER_QUEUE,
  type ReminderJob,
} from './notification-queues.js';
import { PushDelivery } from './push-delivery.js';
import { RESTORE_EVERY_MS, SessionReminders } from './session-reminders.js';

const RESTORE_JOB = 'restore';

/**
 * The consumer side of the background jobs, inside the API process. A failed
 * job is retried by BullMQ; a job interrupted by a crash is picked up again.
 */
@Injectable()
export class NotificationWorkers implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationWorkers.name);
  private readonly workers: Worker[] = [];
  private lastRedisError = 0;

  constructor(
    private readonly queues: NotificationQueues,
    private readonly delivery: PushDelivery,
    private readonly reminders: SessionReminders,
  ) {}

  onModuleInit(): void {
    const { connection } = this.queues;
    if (!connection) {
      this.logger.warn(
        'Background jobs are off (REDIS_URL is not set): no push notifications or session reminders',
      );
      return;
    }
    this.start(PUSH_QUEUE, connection, (job) => this.push(job));
    this.start(REMINDER_QUEUE, connection, (job) =>
      job.name === RESTORE_JOB
        ? this.reminders.restore()
        : this.reminders.send(job.data as ReminderJob),
    );
    // Runs now and then every few minutes; stored once in Redis, however many APIs start.
    this.queues.reminders
      ?.upsertJobScheduler(
        RESTORE_JOB,
        { every: RESTORE_EVERY_MS },
        { name: RESTORE_JOB },
      )
      .catch((error: Error) =>
        this.logger.error(
          `Could not schedule the reminder check: ${error.message}`,
        ),
      );
  }

  /** Graceful shutdown: running jobs finish first, waiting jobs stay in Redis. */
  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.workers.map((worker) => worker.close()));
  }

  private async push(job: Job): Promise<void> {
    const data = job.data as PushJob;
    const failed = await this.delivery.deliver(data);
    if (failed.length === 0) return;
    // The next attempt only repeats the failed phones.
    await job.updateData({ ...data, retryDeviceIds: failed });
    throw new Error(`${failed.length} device(s) could not be reached`);
  }

  private start(
    queue: string,
    connection: ConnectionOptions,
    process: (job: Job) => Promise<void>,
  ): void {
    const run = async (job: Job) => {
      try {
        await process(job);
      } catch (error) {
        if (!isPermanentFailure(error)) throw error;
        throw new UnrecoverableError((error as Error).message); // No retries.
      }
    };
    const worker = new Worker(queue, run, {
      connection,
      prefix: this.queues.prefix,
      concurrency: 5,
    });
    worker.on('ready', () => this.logger.log(`Worker "${queue}" is ready`));
    worker.on('error', (error) => {
      // BullMQ reconnects by itself, with an error every few seconds until then.
      // Log an outage once: an error after a quiet minute is a new one.
      const ongoing = Date.now() - this.lastRedisError < 60_000;
      this.lastRedisError = Date.now();
      if (ongoing) return;
      this.logger.warn(
        `Background jobs are waiting for Redis: ${error.message}`,
      );
    });
    worker.on('failed', (job, error) => {
      const next = job?.finishedOn ? 'giving up' : 'trying again';
      this.logger.warn(
        `Job ${queue}/${job?.id} failed (attempt ${job?.attemptsMade} of ${job?.opts.attempts}), ${next}: ${error.message}`,
      );
    });
    worker.on('completed', (job) => {
      if (job.attemptsMade > 1) {
        this.logger.log(
          `Job ${queue}/${job.id} recovered on attempt ${job.attemptsMade}`,
        );
      }
    });
    this.workers.push(worker);
  }
}
