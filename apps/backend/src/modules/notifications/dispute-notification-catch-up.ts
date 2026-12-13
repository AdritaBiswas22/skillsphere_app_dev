import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { DisputeOutcome } from '../admin/disputes/dto/disputes.dto.js';
import { RESOLUTION_LAUNCHED } from '../admin/disputes/resolution-launch.js';
import {
  NotificationEvents,
  type ReportedDispute,
  type ResolvedDispute,
} from './notification-events.js';

const EVERY_MS = 60_000;

/** How far back a restart looks for disputes whose notifications were lost. */
export const CATCH_UP_WINDOW_MS = 2 * 60 * 60_000;

export interface CatchUpResult {
  /** Disputes whose "New dispute" notifications were sent again. */
  reported: number;
  /** Decisions whose "Problem reviewed" notifications were sent again. */
  resolved: number;
  /** Failed dispute notifications still waiting for another try. */
  waiting: number;
}

/**
 * Sends dispute notifications that were lost (Phase 12.4E, option A). No new
 * table: everything is read from the sessions, the ledger and the notifications.
 *
 * Dispute notifications are sent right after the database transaction commits.
 * Two things can lose them:
 *  - The process stops in between (a crash). Then nothing in memory survives,
 *    so at startup this looks at disputes reported or decided BEFORE the
 *    start (up to 2 hours back) of which NOBODY got the notification, and
 *    sends it through the same code as the original.
 *  - Sending fails while the process keeps running (e.g. the database is
 *    briefly unreachable). NotificationEvents keeps those and this tries them
 *    again every minute (up to 30 times).
 *
 * Safe to repeat and to run in several processes at once: each recipient can
 * have only one notification per event (unique dedupe key). It never touches
 * credits, decisions or anything but notifications and live updates.
 *
 * "Nobody got it" is the test on purpose: notifications can be deleted, and a
 * notification that one recipient deleted must not come back. A restart re-sends
 * an event only if every recipient's copy is missing.
 */
@Injectable()
export class DisputeNotificationCatchUp
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(DisputeNotificationCatchUp.name);
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> = Promise.resolve();
  /** Events before this may have been lost by an earlier process. */
  private startedAt = new Date();
  /** True once the startup check succeeded (it is repeated until it does). */
  private restartChecked = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: NotificationEvents,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    if (!RESOLUTION_LAUNCHED) return;
    if (!this.config.get('NOTIFICATION_CATCH_UP', { infer: true })) return;
    this.startedAt = new Date();
    void this.tick();
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  /** One run after the other in this process. Never throws. */
  tick(): Promise<CatchUpResult | undefined> {
    const next = this.running.then(() => this.run());
    this.running = next.catch(() => undefined);
    return next.catch((error: Error) => {
      this.logger.error(
        `Could not check for lost dispute notifications: ${error.message}`,
      );
      return undefined;
    });
  }

  /** The startup check (until it succeeds once), then the failed ones. */
  private async run(): Promise<CatchUpResult> {
    let found = { reported: 0, resolved: 0 };
    if (!this.restartChecked) {
      found = await this.recover(this.startedAt);
      this.restartChecked = true;
    }
    return { ...found, waiting: await this.events.retryFailed() };
  }

  /**
   * Sends the notifications of disputes reported or decided before `before`
   * (and at most 2 hours earlier) that nobody received. Safe to call any time.
   */
  async recover(before: Date): Promise<{ reported: number; resolved: number }> {
    const from = new Date(before.getTime() - CATCH_UP_WINDOW_MS);

    // "New dispute": no administrator has it, and it is still undecided.
    const reported = await this.prisma.$queryRaw<ReportedDispute[]>`
      SELECT s.id AS "sessionId", k.name AS "skillName",
             p.display_name AS "reporterName",
             s.teacher_id AS "teacherId", s.learner_id AS "learnerId"
        FROM learning_sessions s
        JOIN skills k ON k.id = s.skill_id
        JOIN profiles p ON p.user_id = s.disputed_by_id
       WHERE s.disputed_at >= ${from} AND s.disputed_at < ${before}
         AND s.dispute_resolved_at IS NULL
         AND NOT EXISTS (
               SELECT 1 FROM notifications n
                WHERE n.dedupe_key = 'admin-dispute:' || s.id::text)
       ORDER BY s.disputed_at`;
    for (const dispute of reported) {
      await this.events.disputeReported(dispute);
    }

    // "Problem reviewed": neither participant has it. The credits come from
    // the ledger rows the decision wrote (never paid again here).
    const resolved = await this.prisma.$queryRaw<
      (Omit<ResolvedDispute, 'outcome'> & { outcome: DisputeOutcome })[]
    >`
      SELECT s.id AS "sessionId", k.name AS "skillName",
             s.teacher_id AS "teacherId", s.learner_id AS "learnerId",
             s.dispute_outcome::text AS outcome,
             s.dispute_resolution_note AS note,
             COALESCE((SELECT SUM(t.available_change) FROM credit_transactions t
                        WHERE t.session_id = s.id
                          AND t.idempotency_key = 'resolve:' || s.id::text || ':refund'), 0
                     )::float8 AS "toLearner",
             COALESCE((SELECT SUM(t.available_change) FROM credit_transactions t
                        WHERE t.session_id = s.id
                          AND t.idempotency_key = 'resolve:' || s.id::text || ':transfer'), 0
                     )::float8 AS "toTeacher"
        FROM learning_sessions s
        JOIN skills k ON k.id = s.skill_id
       WHERE s.dispute_resolved_at >= ${from} AND s.dispute_resolved_at < ${before}
         AND NOT EXISTS (
               SELECT 1 FROM notifications n
                WHERE n.user_id IN (s.teacher_id, s.learner_id)
                  AND n.dedupe_key = 'dispute-resolved:' || s.id::text)
       ORDER BY s.dispute_resolved_at`;
    for (const decision of resolved) {
      await this.events.disputeResolved(decision);
    }

    if (reported.length + resolved.length > 0) {
      this.logger.warn(
        `Sent lost dispute notifications again: ${reported.length} reported, ${resolved.length} decided`,
      );
    }
    return { reported: reported.length, resolved: resolved.length };
  }
}
