import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isPermanentFailure } from '../sessions/booking-db.js';
import {
  SESSION_SELECT,
  type SessionRow,
  toSessionDto,
} from '../sessions/session.mapper.js';
import { NotificationQueues, type ReminderJob } from './notification-queues.js';
import { NotificationsService } from './notifications.service.js';

const VIDEO_LEAD = 15;

/**
 * Reminders are sent `minutes` before a session starts (longest first). A late
 * one (the backend was off) is still useful while more than `minimum` minutes
 * are left: below that, it leaves it to the next one. The last reminder comes when
 * the video class opens.
 */
const LEADS = [
  { minutes: 24 * 60, minimum: 2 * 60 },
  { minutes: 60, minimum: VIDEO_LEAD },
  { minutes: VIDEO_LEAD, minimum: 0 },
] as const;

/** How often missing reminder jobs are restored (see `restore`). */
export const RESTORE_EVERY_MS = 10 * 60_000;

const MINUTE = 60_000;

/** The real time left, e.g. "in 1 hour", "in about 5 hours" or "in 10 minutes". */
function timeLeft(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return `in ${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return `in ${minutes % 60 === 0 ? '' : 'about '}${hours} hour${hours === 1 ? '' : 's'}`;
}

interface ScheduledSession {
  id: string;
  startsAt: Date;
}

/**
 * Session reminders. Each one is a delayed job for an exact time. Nothing has to
 * be removed when a session is cancelled or moved: `send` checks the session again.
 */
@Injectable()
export class SessionReminders {
  private readonly logger = new Logger(SessionReminders.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: NotificationQueues,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Plans the reminders of a newly booked or moved session. */
  schedule(session: ScheduledSession, now = new Date()): void {
    for (const { minutes } of LEADS) {
      const delay =
        session.startsAt.getTime() - minutes * MINUTE - now.getTime();
      if (delay > 0) this.add(session, minutes, delay);
    }
  }

  /**
   * Safety net: adds the jobs again for sessions that start soon, in case Redis
   * was down or lost them. Existing jobs are ignored (same job id). A reminder
   * missed by less than two runs is still sent, unless the session was only
   * booked or changed after its reminder time.
   */
  async restore(now = new Date()): Promise<void> {
    const horizon = LEADS[0].minutes * MINUTE + 2 * RESTORE_EVERY_MS;
    const sessions = await this.prisma.learningSession.findMany({
      where: {
        status: 'SCHEDULED',
        startsAt: { gt: now, lt: new Date(now.getTime() + horizon) },
      },
      select: { id: true, startsAt: true, updatedAt: true },
    });
    for (const session of sessions) {
      this.schedule(session, now);
      for (const { minutes } of LEADS) {
        const due = session.startsAt.getTime() - minutes * MINUTE;
        const late = now.getTime() - due;
        if (
          late >= 0 &&
          late < 2 * RESTORE_EVERY_MS &&
          session.updatedAt.getTime() < due
        ) {
          this.add(session, minutes, 0);
        }
      }
    }
  }

  /**
   * Runs at the reminder time, or later if the backend was off then. Throws if
   * a reminder could not be stored: the job is tried again, and the student who
   * already has it doesn't get a second one.
   */
  async send(job: ReminderJob, now = new Date()): Promise<void> {
    const { sessionId, startsAt, leadMinutes } = job;
    const name = `Reminder ${sessionId} (${leadMinutes} min before)`;
    const row = await this.prisma.learningSession.findUnique({
      where: { id: sessionId },
      select: SESSION_SELECT,
    });
    const left = startsAt - now.getTime();
    const obsolete = this.obsolete(row, job, left);
    if (!row || obsolete) {
      this.logger.log(`${name} skipped: ${obsolete}`);
      return;
    }

    const { teacher, learner, skill } = toSessionDto(row, row.teacherId, now);
    const when = timeLeft(left);
    const isVideoClass =
      leadMinutes === VIDEO_LEAD &&
      this.config.get('LIVEKIT_URL', { infer: true });
    const common = {
      type: 'SESSION_REMINDER',
      title: isVideoClass ? 'Upcoming video class' : 'Upcoming session',
      entityId: sessionId,
      dedupeKey: `session-reminder:${sessionId}:${startsAt}:${leadMinutes}`,
    } as const;
    // Both are tried, so one student's failure doesn't cost the other's reminder.
    const results = await Promise.allSettled([
      this.notifications.notifyOrThrow({
        ...common,
        userId: teacher.userId,
        body: `You're teaching ${skill.name} to ${learner.displayName} ${when}.`,
      }),
      this.notifications.notifyOrThrow({
        ...common,
        userId: learner.userId,
        body: `You're learning ${skill.name} with ${teacher.displayName} ${when}.`,
      }),
    ]);
    const errors = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as Error] : [],
    );
    if (errors.length > 0) {
      throw errors.find((error) => !isPermanentFailure(error)) ?? errors[0];
    }
    const sent = results.some((r) => r.status === 'fulfilled' && r.value);
    this.logger.log(`${name} ${sent ? 'sent' : 'skipped: already sent'}`);
  }

  /** Why the reminder must not be sent any more, if so. */
  private obsolete(
    row: SessionRow | null,
    { startsAt, leadMinutes }: ReminderJob,
    left: number,
  ): string | undefined {
    if (!row) return 'the session no longer exists';
    if (row.status !== 'SCHEDULED') {
      return `the session is ${row.status.toLowerCase()}`;
    }
    if (row.startsAt.getTime() !== startsAt) return 'the session was moved';
    if (left <= 0) return 'expired, the session has already started';
    const lead = LEADS.find(({ minutes }) => minutes === leadMinutes);
    if (left <= (lead?.minimum ?? 0) * MINUTE) {
      return 'expired, the next reminder replaces it';
    }
    return undefined;
  }

  private add(
    session: ScheduledSession,
    leadMinutes: number,
    delay: number,
  ): void {
    this.queues.addReminder(
      {
        sessionId: session.id,
        startsAt: session.startsAt.getTime(),
        leadMinutes,
      },
      delay,
    );
  }
}
