import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type ConnectionOptions, type JobsOptions, Queue } from 'bullmq';
import type { Env } from '../../config/env.validation.js';

export const PUSH_QUEUE = 'push';
export const REMINDER_QUEUE = 'session-reminders';

/** Delivers one notification to its recipient's phones. */
export interface PushJob {
  notificationId: string;
  /** createdAt (ms) the job was made for: a newer chat message makes it outdated. */
  version: number;
  /** Set after a partial failure: only these devices still need the push. */
  retryDeviceIds?: string[];
}

/** Reminds both participants, if the session is still booked for exactly this time. */
export interface ReminderJob {
  sessionId: string;
  startsAt: number;
  leadMinutes: number;
}

/**
 * The producer side of the background jobs (BullMQ on Redis).
 *
 * Adding a job never blocks or fails the request that caused it: while Redis is
 * down the job waits in memory and is added once it is back. Without REDIS_URL
 * jobs are switched off and only in-app notifications work.
 */
@Injectable()
export class NotificationQueues implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationQueues.name);
  /** Shared with the workers. Undefined = background jobs are switched off. */
  readonly connection?: ConnectionOptions;
  /** Keeps databases apart when several APIs share one Redis (dev, demo, tests). */
  readonly prefix: string;
  readonly push?: Queue;
  readonly reminders?: Queue;

  constructor(config: ConfigService<Env, true>) {
    const database = new URL(config.get('DATABASE_URL', { infer: true }))
      .pathname;
    this.prefix = `skillsphere-${database.slice(1)}`;
    const url = config.get('REDIS_URL', { infer: true });
    if (!url) return;
    this.connection = { url, maxRetriesPerRequest: null };
    this.push = this.createQueue(PUSH_QUEUE, this.connection);
    this.reminders = this.createQueue(REMINDER_QUEUE, this.connection);
  }

  addPush(job: PushJob, delay: number): void {
    // The job id makes BullMQ ignore a second job for the same notification.
    this.add(this.push, 'push', job, {
      jobId: `${job.notificationId}-${job.version}`,
      delay,
    });
  }

  addReminder(job: ReminderJob, delay: number): void {
    this.add(this.reminders, 'remind', job, {
      jobId: `${job.sessionId}-${job.startsAt}-${job.leadMinutes}`,
      delay,
      // Outlasts a database outage of about 40 minutes.
      attempts: 10,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.push?.close(), this.reminders?.close()]);
  }

  private createQueue(name: string, connection: ConnectionOptions): Queue {
    const queue = new Queue(name, {
      connection,
      prefix: this.prefix,
      defaultJobOptions: {
        // 5 s, 10 s, 20 s, 40 s ... between attempts.
        attempts: 5,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: { age: 86_400 },
        removeOnFail: { age: 7 * 86_400 },
      },
    });
    // Without a listener a lost Redis connection would crash the process. The
    // workers log it (once), so nothing is logged here.
    queue.on('error', () => {});
    return queue;
  }

  private add(
    queue: Queue | undefined,
    name: string,
    data: PushJob | ReminderJob,
    options: JobsOptions,
  ): void {
    queue?.add(name, data, options).catch((error: Error) => {
      this.logger.warn(`Could not queue a ${name} job: ${error.message}`);
    });
  }
}
