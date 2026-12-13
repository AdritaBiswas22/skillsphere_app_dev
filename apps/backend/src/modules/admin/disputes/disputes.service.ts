import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { CreditsService } from '../../credits/credits.service.js';
import type { Payout } from '../../credits/settlement-split.js';
import {
  isCheckViolation,
  isUniqueViolation,
  lockSession,
} from '../../sessions/booking-db.js';
import { NotificationEvents } from '../../notifications/notification-events.js';
import { VideoRooms } from '../../video/video-rooms.js';
import { DisputeErrorCode } from './disputes.errors.js';
import {
  type DisputeDetailRow,
  type DisputePayouts,
  type DisputeRow,
  toDisputeDetail,
  toDisputeListItem,
} from './disputes.mapper.js';
import type {
  DisputeDetailDto,
  DisputeListQueryDto,
  DisputeOutcome,
  DisputePageDto,
  ResolveDisputeDto,
} from './dto/disputes.dto.js';
import {
  AUDIT_PRIVATE_NOTE_KEY,
  outcomeAllowed,
  TEACHER_SHARE,
} from './resolution-launch.js';

type Tx = Prisma.TransactionClient;

/** What the resolution needs to know about the session, read under its locks. */
interface ResolvableRow {
  id: string;
  teacherId: string;
  learnerId: string;
  status: string;
  creditCost: number;
  resolvedAt: Date | null;
  skillName: string;
}

/** Database rule names that may appear in a refusal, for the log (never data). */
const RULE_NAME =
  /\b(?:learning_sessions|admin_audit_log|credit_transactions)_\w+/u;

/**
 * The columns of a list row. Never the dispute reason, email addresses or
 * notes: those are only selected by the detail query (decision J).
 */
const LIST_COLUMNS = Prisma.sql`
  s.id AS "sessionId", s.status::text AS status,
  s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.timezone,
  s.credit_cost::float8 AS "creditCost",
  s.disputed_at AS "disputedAt", s.disputed_by_id AS "disputedById",
  k.id AS "skillId", k.name AS "skillName",
  s.teacher_id AS "teacherId", tp.display_name AS "teacherName",
  tu.name AS "teacherUniversityName", tu.short_name AS "teacherUniversityShortName",
  s.learner_id AS "learnerId", lp.display_name AS "learnerName",
  lu.name AS "learnerUniversityName", lu.short_name AS "learnerUniversityShortName",
  s.dispute_resolved_at AS "resolvedAt", s.dispute_outcome::text AS outcome,
  s.dispute_resolved_by_id AS "resolvedById", rp.display_name AS "resolvedByName"`;

const LIST_JOINS = Prisma.sql`
  JOIN skills k ON k.id = s.skill_id
  JOIN users t ON t.id = s.teacher_id
  LEFT JOIN profiles tp ON tp.user_id = t.id
  LEFT JOIN universities tu ON tu.id = t.university_id
  JOIN users l ON l.id = s.learner_id
  LEFT JOIN profiles lp ON lp.user_id = l.id
  LEFT JOIN universities lu ON lu.id = l.university_id
  LEFT JOIN profiles rp ON rp.user_id = s.dispute_resolved_by_id`;

const STATES = {
  // Oldest report first (decision G); uses learning_sessions_open_disputes_idx.
  open: {
    where: Prisma.sql`s.dispute_resolved_at IS NULL`,
    order: Prisma.sql`s.disputed_at ASC, s.id ASC`,
  },
  resolved: {
    where: Prisma.sql`s.dispute_resolved_at IS NOT NULL`,
    order: Prisma.sql`s.dispute_resolved_at DESC, s.id DESC`,
  },
} as const;

/**
 * Disputed sessions for administrators: read-only views (Phase 12.4B) and the
 * decision (Phase 12.4C). The views run in READ ONLY transactions, so
 * PostgreSQL refuses any write there. The decision is one transaction: the
 * decision, the final status, the payout and the audit entry are saved
 * together or not at all.
 *
 * Raw SQL, because the dispute columns only exist after the Phase 11 and 12
 * launch; the controller is only registered then (RESOLUTION_LAUNCHED).
 */
@Injectable()
export class DisputesService {
  private readonly logger = new Logger(DisputesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly credits: CreditsService,
    private readonly videoRooms: VideoRooms,
    private readonly events: NotificationEvents,
  ) {}

  list({
    state,
    page,
    pageSize,
  }: DisputeListQueryDto): Promise<DisputePageDto> {
    const { where, order } = STATES[state];
    return this.readOnly(async (tx) => {
      const [{ total }] = await tx.$queryRaw<{ total: number }[]>`
        SELECT COUNT(*)::int AS total FROM learning_sessions s
         WHERE s.disputed_at IS NOT NULL AND ${where}`;
      const rows = await tx.$queryRaw<DisputeRow[]>`
        SELECT ${LIST_COLUMNS}
          FROM learning_sessions s ${LIST_JOINS}
         WHERE s.disputed_at IS NOT NULL AND ${where}
         ORDER BY ${order}
         LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
      return {
        items: rows.map(toDisputeListItem),
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      };
    });
  }

  detail(sessionId: string): Promise<DisputeDetailDto> {
    return this.readOnly(async (tx) => {
      const [row] = await tx.$queryRaw<DisputeDetailRow[]>`
        SELECT ${LIST_COLUMNS},
               s.dispute_reason AS reason,
               s.dispute_resolution_note AS note,
               t.email AS "teacherEmail", l.email AS "learnerEmail",
               s.created_at AS "bookedAt", s.updated_at AS "updatedAt",
               s.learner_confirmed_at AS "learnerConfirmedAt",
               s.teacher_confirmed_at AS "teacherConfirmedAt",
               a.details ->> ${AUDIT_PRIVATE_NOTE_KEY} AS "privateNote"
          FROM learning_sessions s ${LIST_JOINS}
          LEFT JOIN admin_audit_log a
                 ON a.action = 'DISPUTE_RESOLVED' AND a.target_id = s.id
         WHERE s.id = ${sessionId}::uuid AND s.disputed_at IS NOT NULL`;
      // Unknown, or never disputed: the same answer, so ids can't be probed.
      if (!row) throw this.notFound();
      const [credits, teacher, learner] = [
        await this.credits.sessionHistory(tx, sessionId),
        await this.credits.balance(tx, row.teacherId),
        await this.credits.balance(tx, row.learnerId),
      ];
      // The settlement preview (decision F): for an open dispute, what
      // settle() would pay out for each decision, from the same code
      // (CreditsService.payout()) and the same snapshot. Reads only.
      const payouts = row.resolvedAt ? null : await this.payouts(tx, sessionId);
      return toDisputeDetail(row, credits, { teacher, learner }, payouts);
    });
  }

  /**
   * Decides an open dispute, once and for all (decisions A, B, D, E, F, K):
   *
   * 1. the same per-student locks as booking, cancelling, completing and
   *    reporting a problem, so nothing else changes the session meanwhile;
   * 2. checks: a dispute exists (404), it is still open (409), the outcome is
   *    allowed for this session (400), the administrator isn't a participant;
   * 3. the decision and the final status, only if the dispute is still open;
   * 4. the payout of exactly the credits held (idempotency keys resolve:<id>:…);
   * 5. the audit entry, with the private note if there is one.
   *
   * At COMMIT the database checks the payout against the decision, that the
   * decision is audited and that the decider is an administrator; any refusal
   * undoes all of it. Only after the commit: the video room check, and both
   * students are notified (never with the private note or the administrator).
   */
  async resolve(
    adminId: string,
    sessionId: string,
    { outcome, note, privateNote }: ResolveDisputeDto,
    now: Date = new Date(),
  ): Promise<DisputeDetailDto> {
    const refund = outcome === 'LEARNER_REFUNDED';
    let decided: {
      session: ResolvableRow;
      paid: Payout;
    };
    try {
      decided = await this.prisma.$transaction(async (tx) => {
        await lockSession(tx, sessionId);
        const [session] = await tx.$queryRaw<ResolvableRow[]>`
          SELECT s.id, s.teacher_id AS "teacherId", s.learner_id AS "learnerId",
                 s.status::text AS status, s.credit_cost::float8 AS "creditCost",
                 s.dispute_resolved_at AS "resolvedAt", k.name AS "skillName"
            FROM learning_sessions s JOIN skills k ON k.id = s.skill_id
           WHERE s.id = ${sessionId}::uuid AND s.disputed_at IS NOT NULL`;
        if (!session) throw this.notFound();
        if (session.resolvedAt || session.status !== 'SCHEDULED') {
          throw this.alreadyResolved();
        }
        if ([session.teacherId, session.learnerId].includes(adminId)) {
          throw new ForbiddenException({
            message: 'You cannot decide a dispute about your own session.',
            code: DisputeErrorCode.OWN_SESSION,
          });
        }
        if (!outcomeAllowed(outcome, session.creditCost)) {
          throw new BadRequestException({
            message: 'A free session cannot be split: nothing was paid.',
            code: DisputeErrorCode.OUTCOME_NOT_ALLOWED,
          });
        }

        const changed = await tx.$executeRaw`
          UPDATE learning_sessions
             SET status = ${refund ? 'CANCELLED' : 'COMPLETED'}::learning_session_status,
                 dispute_resolved_at = ${now},
                 dispute_resolved_by_id = ${adminId}::uuid,
                 dispute_outcome = ${outcome}::dispute_outcome,
                 dispute_resolution_note = ${note},
                 cancelled_at = ${refund ? now : null}::timestamptz,
                 completed_at = ${refund ? null : now}::timestamptz,
                 proposed_starts_at = NULL, proposed_ends_at = NULL,
                 proposed_timezone = NULL, proposed_by_id = NULL, proposed_at = NULL,
                 updated_at = ${now}
           WHERE id = ${sessionId}::uuid AND status = 'SCHEDULED'
             AND disputed_at IS NOT NULL AND dispute_resolved_at IS NULL`;
        if (changed !== 1) throw this.alreadyResolved();

        const paid = await this.credits.settle(
          tx,
          session,
          TEACHER_SHARE[outcome],
          'resolve',
        );
        const details = JSON.stringify({
          outcome,
          ...paid,
          note,
          ...(privateNote ? { [AUDIT_PRIVATE_NOTE_KEY]: privateNote } : {}),
        });
        await tx.$executeRaw`
          INSERT INTO admin_audit_log (id, admin_id, action, target_id, details)
          VALUES (uuidv7(), ${adminId}::uuid, 'DISPUTE_RESOLVED',
                  ${sessionId}::uuid, ${details}::jsonb)`;
        return { session, paid };
      });
    } catch (error) {
      throw this.refusal(error, sessionId);
    }
    // A refunded session is cancelled: its video room closes now. The check
    // runs in the background and never fails the request.
    this.videoRooms.check();
    // Never throws; each student is told once (dedupe key per session).
    const { session, paid } = decided;
    await this.events.disputeResolved({
      sessionId,
      skillName: session.skillName,
      teacherId: session.teacherId,
      learnerId: session.learnerId,
      outcome,
      note,
      ...paid,
    });
    return this.detail(sessionId);
  }

  /** CreditsService.payout() for every decision, one after the other. */
  private async payouts(tx: Tx, sessionId: string): Promise<DisputePayouts> {
    const payout = (outcome: DisputeOutcome) =>
      this.credits.payout(tx, sessionId, TEACHER_SHARE[outcome]);
    return {
      LEARNER_REFUNDED: await payout('LEARNER_REFUNDED'),
      SPLIT: await payout('SPLIT'),
      TEACHER_PAID: await payout('TEACHER_PAID'),
    };
  }

  /**
   * One snapshot (REPEATABLE READ), and READ ONLY: a write in here would be
   * refused by PostgreSQL.
   */
  private readOnly<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
      return work(tx);
    });
  }

  /** Our own answers pass; the database's refusals become a safe 409. */
  private refusal(error: unknown, sessionId: string): unknown {
    if (error instanceof HttpException) return error;
    // A second decision or payout for the same session.
    if (isUniqueViolation(error)) return this.alreadyResolved();
    if (isCheckViolation(error)) {
      const message = (error as { message?: unknown }).message;
      const rule =
        (typeof message === 'string' && RULE_NAME.exec(message)?.[0]) ||
        'check_violation';
      // Only the session id and the rule's name: never notes or amounts.
      this.logger.warn(
        `Dispute decision for session ${sessionId} refused by the database (${rule})`,
      );
      return new ConflictException({
        message:
          'The decision was refused and nothing was changed. Reload the dispute and try again.',
        code: DisputeErrorCode.RESOLUTION_REFUSED,
      });
    }
    return error;
  }

  private alreadyResolved(): ConflictException {
    return new ConflictException({
      message: 'This dispute has already been decided.',
      code: DisputeErrorCode.DISPUTE_ALREADY_RESOLVED,
    });
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      message: 'There is no dispute for this session.',
      code: DisputeErrorCode.DISPUTE_NOT_FOUND,
    });
  }
}
