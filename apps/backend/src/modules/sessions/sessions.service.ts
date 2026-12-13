import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CreditsService } from '../credits/credits.service.js';
import { ifLaunched, LAUNCHED } from '../credits/launch.js';
import { teacherShareWhenCancelled } from '../credits/price.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { VideoRooms } from '../video/video-rooms.js';
import {
  hasOverlap,
  isOverlapViolation,
  lockParticipants,
  lockSession,
  sessionConflict,
} from './booking-db.js';
import { sessionWindow } from './booking-time.js';
import { BookingErrorCode } from './booking.errors.js';
import type {
  CancelSessionDto,
  ReportProblemDto,
  RescheduleProposalDto,
  SessionDto,
  SessionListQueryDto,
  SessionPageDto,
} from './dto/sessions.dto.js';
import {
  SESSION_SELECT,
  type SessionRow,
  toSessionDto,
} from './session.mapper.js';

/** Clears an open reschedule proposal (all five columns together, per the CHECK). */
const NO_PROPOSAL = {
  proposedStartsAt: null,
  proposedEndsAt: null,
  proposedTimezone: null,
  proposedById: null,
  proposedAt: null,
} as const;

const DAY = 24 * 3_600_000;

/**
 * Booked sessions. Lifecycle: SCHEDULED -> COMPLETED (both participants
 * confirmed, or 24 hours after the end) | CANCELLED (either participant, before
 * the start). A disputed session stays SCHEDULED. A reschedule is a
 * proposal on the session; the agreed time only changes when the OTHER
 * participant accepts it. Every change is a conditional update, so two
 * concurrent actions can never both apply.
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: NotificationEvents,
    private readonly credits: CreditsService,
    private readonly videoRooms: VideoRooms,
  ) {}

  async list(
    userId: string,
    query: SessionListQueryDto,
    now = new Date(),
  ): Promise<SessionPageDto> {
    const mine: Prisma.LearningSessionWhereInput = {
      OR: [{ teacherId: userId }, { learnerId: userId }],
    };
    const byView: Record<
      SessionListQueryDto['view'],
      Prisma.LearningSessionWhereInput
    > = {
      upcoming: { status: 'SCHEDULED' },
      completed: { status: 'COMPLETED' },
      cancelled: { status: 'CANCELLED' },
      all: {},
    };
    const where = { AND: [mine, byView[query.view]] };
    const orderBy: Prisma.LearningSessionOrderByWithRelationInput[] =
      query.view === 'upcoming'
        ? [{ startsAt: 'asc' }, { id: 'asc' }]
        : [{ startsAt: 'desc' }, { id: 'desc' }];

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.learningSession.count({ where }),
      this.prisma.learningSession.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: SESSION_SELECT,
      }),
    ]);
    return {
      items: rows.map((row) => toSessionDto(row, userId, now)),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  async get(
    userId: string,
    sessionId: string,
    now = new Date(),
  ): Promise<SessionDto> {
    return toSessionDto(
      await this.findForParticipant(this.prisma, userId, sessionId),
      userId,
      now,
    );
  }

  /**
   * Proposes a new time. The booking keeps its current time until the other
   * participant accepts. Replaces your own earlier proposal; refused while the
   * other participant's proposal is waiting for your answer.
   */
  async proposeReschedule(
    userId: string,
    sessionId: string,
    dto: RescheduleProposalDto,
    now: Date = new Date(),
  ): Promise<SessionDto> {
    const session = await this.findForParticipant(
      this.prisma,
      userId,
      sessionId,
    );
    this.assertChangeable(session, now);
    if (session.proposedById && session.proposedById !== userId) {
      throw new ConflictException({
        message:
          'The other participant already proposed a new time. Accept or decline it first.',
        code: BookingErrorCode.RESCHEDULE_PENDING_FROM_OTHER,
      });
    }
    const window = sessionWindow(dto.startsAt, dto.durationMinutes, now);
    if (
      window.startsAt.getTime() === session.startsAt.getTime() &&
      window.endsAt.getTime() === session.endsAt.getTime()
    ) {
      throw new BadRequestException({
        message: 'That is the current time of the session.',
        code: BookingErrorCode.SAME_TIME,
      });
    }
    const repeated =
      session.proposedById === userId &&
      session.proposedStartsAt?.getTime() === window.startsAt.getTime() &&
      session.proposedEndsAt?.getTime() === window.endsAt.getTime();
    // Your own calendar must be free (theirs is checked when they accept).
    if (await hasOverlap(this.prisma, [userId], window, sessionId)) {
      throw sessionConflict('You already have another session at that time.');
    }

    const { count } = await this.prisma.learningSession.updateMany({
      where: {
        id: sessionId,
        status: 'SCHEDULED',
        startsAt: { gt: now },
        OR: [{ proposedById: null }, { proposedById: userId }],
      },
      data: {
        proposedStartsAt: window.startsAt,
        proposedEndsAt: window.endsAt,
        proposedTimezone: dto.timezone,
        proposedById: userId,
        // Sending the same proposal again doesn't make it a new one.
        proposedAt: repeated ? session.proposedAt : now,
      },
    });
    if (count === 0) return this.refuseStale(userId, sessionId, now);
    const proposed = await this.get(userId, sessionId, now);
    await this.events.rescheduleProposed(proposed);
    return proposed;
  }

  /**
   * The OTHER participant accepts the proposal: in one transaction, lock both
   * calendars, re-check overlaps (excluding this session), then move the
   * booking and clear the proposal. The overlap trigger re-checks in SQL.
   */
  async acceptReschedule(
    userId: string,
    sessionId: string,
    now: Date = new Date(),
  ): Promise<SessionDto> {
    try {
      const { moved, proposedAt } = await this.prisma.$transaction(
        async (tx) => {
          const session = await this.findForParticipant(tx, userId, sessionId);
          this.assertChangeable(session, now);
          const proposal = this.requireProposal(session);
          if (proposal.proposedById === userId) {
            throw new ForbiddenException({
              message: 'The other participant has to confirm your proposal.',
              code: BookingErrorCode.NOT_PROPOSAL_RECIPIENT,
            });
          }
          if (proposal.startsAt.getTime() <= now.getTime()) {
            throw new BadRequestException({
              message:
                'The proposed time has already passed. Decline it and propose a new one.',
              code: BookingErrorCode.INVALID_SESSION_TIME,
            });
          }

          await lockParticipants(tx, session.teacherId, session.learnerId);
          const window = {
            startsAt: proposal.startsAt,
            endsAt: proposal.endsAt,
          };
          if (
            await hasOverlap(
              tx,
              [session.teacherId, session.learnerId],
              window,
              sessionId,
            )
          ) {
            throw sessionConflict(
              'The proposed time overlaps another session for one of you.',
            );
          }

          const cost = await this.credits.sessionCost(
            tx,
            session.requestId,
            window,
          );
          // Only applies if nothing changed since we read it (no withdraw/replace/cancel in between).
          const { count } = await tx.learningSession.updateMany({
            where: {
              id: sessionId,
              status: 'SCHEDULED',
              proposedById: proposal.proposedById,
              proposedAt: proposal.proposedAt,
            },
            data: {
              startsAt: proposal.startsAt,
              endsAt: proposal.endsAt,
              timezone: proposal.timezone,
              ...ifLaunched({ creditCost: cost }),
              ...NO_PROPOSAL,
            },
          });
          if (count === 0) {
            throw new ConflictException({
              message: 'The proposal changed in the meantime. Please refresh.',
              code: BookingErrorCode.NO_RESCHEDULE_PROPOSAL,
            });
          }
          // Too expensive? Then everything above is rolled back.
          await this.credits.hold(
            tx,
            session,
            cost,
            `reschedule:${sessionId}:${proposal.proposedAt.getTime()}`,
          );
          const row = await this.findForParticipant(tx, userId, sessionId);
          return {
            moved: toSessionDto(row, userId, now),
            proposedAt: proposal.proposedAt,
          };
        },
      );
      this.videoRooms.check();
      await this.events.rescheduleAccepted(moved, proposedAt);
      return moved;
    } catch (error) {
      if (isOverlapViolation(error)) throw sessionConflict();
      throw error;
    }
  }

  /** The other participant declines: the proposal is removed, the booking is unchanged. */
  async declineReschedule(
    userId: string,
    sessionId: string,
    now: Date = new Date(),
  ): Promise<SessionDto> {
    const session = await this.findForParticipant(
      this.prisma,
      userId,
      sessionId,
    );
    const proposal = this.requireProposal(session);
    if (proposal.proposedById === userId) {
      throw new ForbiddenException({
        message: 'You made this proposal. Withdraw it instead.',
        code: BookingErrorCode.NOT_PROPOSAL_RECIPIENT,
      });
    }
    const declined = await this.clearProposal(userId, session, proposal, now);
    await this.events.rescheduleDeclined(declined, proposal);
    return declined;
  }

  /** The proposer withdraws their own proposal. */
  async withdrawReschedule(
    userId: string,
    sessionId: string,
    now: Date = new Date(),
  ): Promise<SessionDto> {
    const session = await this.findForParticipant(
      this.prisma,
      userId,
      sessionId,
    );
    const proposal = this.requireProposal(session);
    if (proposal.proposedById !== userId) {
      throw new ForbiddenException({
        message:
          'Only the participant who proposed the new time can withdraw it.',
        code: BookingErrorCode.NOT_PROPOSER,
      });
    }
    const kept = await this.clearProposal(userId, session, proposal, now);
    this.events.rescheduleWithdrawn(kept);
    return kept;
  }

  /**
   * Either participant cancels a SCHEDULED session before it starts. The learner
   * gets the credits back, but only half when cancelling in the last 24 hours
   * before the agreed start: the teacher gets the other half.
   */
  async cancel(
    userId: string,
    sessionId: string,
    dto: CancelSessionDto,
    now: Date = new Date(),
  ): Promise<SessionDto> {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      await lockSession(tx, sessionId);
      const session = await this.findForParticipant(tx, userId, sessionId);
      if (LAUNCHED) this.assertChangeable(session, now);
      const { count } = await tx.learningSession.updateMany({
        where: { id: sessionId, status: 'SCHEDULED' },
        data: {
          status: 'CANCELLED',
          cancelledById: userId,
          cancelledAt: now,
          cancellationReason: dto.reason ?? null,
          ...NO_PROPOSAL,
        },
      });
      if (count === 0) throw this.notScheduled(session);
      const teacherShare = teacherShareWhenCancelled(session, userId, now);
      await this.credits.settle(tx, session, teacherShare, 'cancel');
      return this.findForParticipant(tx, userId, sessionId);
    });
    const result = toSessionDto(cancelled, userId, now);
    this.videoRooms.check();
    await this.events.sessionCancelled(result);
    return result;
  }

  /**
   * A participant confirms that an ended session took place. The second
   * confirmation completes it, and the teacher gets the credits.
   */
  async complete(
    userId: string,
    sessionId: string,
    now: Date = new Date(),
  ): Promise<SessionDto> {
    const confirmed = await this.prisma.$transaction(async (tx) => {
      await lockSession(tx, sessionId);
      const session = await this.findForParticipant(tx, userId, sessionId);
      if (session.status !== 'SCHEDULED') throw this.notScheduled(session);
      if (session.endsAt.getTime() > now.getTime()) {
        throw new ConflictException({
          message: 'A session can be marked completed only after it has ended.',
          code: BookingErrorCode.SESSION_NOT_ENDED,
        });
      }
      if (session.disputedAt) throw this.disputed();
      const { confirmedByMe, confirmedByOther } = toSessionDto(session, userId);
      if (confirmedByMe) return session; // A repeated tap.

      const mine =
        userId === session.teacherId
          ? 'teacherConfirmedAt'
          : 'learnerConfirmedAt';
      const isComplete = confirmedByOther || !LAUNCHED;
      await tx.learningSession.updateMany({
        where: { id: sessionId, status: 'SCHEDULED', endsAt: { lte: now } },
        data: {
          ...ifLaunched({ [mine]: now }),
          ...(isComplete && {
            status: 'COMPLETED',
            completedById: userId,
            completedAt: now,
            ...NO_PROPOSAL,
          }),
        },
      });
      if (isComplete) await this.credits.settle(tx, session, 1, 'complete');
      return this.findForParticipant(tx, userId, sessionId);
    });
    const result = toSessionDto(confirmed, userId, now);
    await this.events.sessionConfirmed(result);
    return result;
  }

  /** Either participant reports a problem. Nothing is paid out until an admin decides. */
  async reportProblem(
    userId: string,
    sessionId: string,
    dto: ReportProblemDto,
    now: Date = new Date(),
  ): Promise<SessionDto> {
    const disputed = await this.prisma.$transaction(async (tx) => {
      await lockSession(tx, sessionId);
      const session = await this.findForParticipant(tx, userId, sessionId);
      if (session.status !== 'SCHEDULED') throw this.notScheduled(session);
      if (!LAUNCHED || session.startsAt.getTime() > now.getTime()) {
        throw new ConflictException({
          message: 'You can report a problem once the session has started.',
          code: BookingErrorCode.SESSION_NOT_STARTED,
        });
      }
      if (session.disputedAt) throw this.disputed();
      await tx.learningSession.updateMany({
        where: { id: sessionId, status: 'SCHEDULED' },
        data: ifLaunched({
          disputedAt: now,
          disputedById: userId,
          disputeReason: dto.reason ?? null,
        }),
      });
      return this.findForParticipant(tx, userId, sessionId);
    });
    const result = toSessionDto(disputed, userId, now);
    this.videoRooms.check();
    await this.events.sessionDisputed(result);
    return result;
  }

  /**
   * Completes every session that ended at least 24 hours ago, unless it is
   * disputed (see AutoCompletion). Safe to run at any time, also twice at once.
   */
  async completeDue(now: Date = new Date()): Promise<void> {
    if (!LAUNCHED) return;
    const dayAgo = new Date(now.getTime() - DAY);
    const due = {
      status: 'SCHEDULED',
      startsAt: { lt: dayAgo }, // Implied by the end, but indexed.
      endsAt: { lte: dayAgo },
      ...ifLaunched({ disputedAt: null }),
    } as const;
    const sessions = await this.prisma.learningSession.findMany({
      where: due,
      select: {
        id: true,
        teacherId: true,
        learnerId: true,
        skill: { select: { name: true } },
      },
    });
    for (const session of sessions) {
      try {
        const completed = await this.prisma.$transaction(async (tx) => {
          await lockSession(tx, session.id);
          const { count } = await tx.learningSession.updateMany({
            where: { ...due, id: session.id },
            data: { status: 'COMPLETED', completedAt: now, ...NO_PROPOSAL },
          });
          if (count > 0) await this.credits.settle(tx, session, 1, 'complete');
          return count > 0;
        });
        if (completed) await this.events.sessionAutoCompleted(session);
      } catch (error) {
        // The others still complete; this one is tried again next time.
        this.logger.error(`Session ${session.id} was not completed`, error);
      }
    }
  }

  // ─────────────────────────────── helpers ───────────────────────────────

  /** Participants only; anyone else gets the same 404 as a missing id. */
  private async findForParticipant(
    db: Prisma.TransactionClient | PrismaService,
    userId: string,
    sessionId: string,
  ): Promise<SessionRow> {
    const row = await db.learningSession.findFirst({
      where: {
        id: sessionId,
        OR: [{ teacherId: userId }, { learnerId: userId }],
      },
      select: SESSION_SELECT,
    });
    if (!row) {
      throw new NotFoundException({
        message: 'Session not found.',
        code: BookingErrorCode.SESSION_NOT_FOUND,
      });
    }
    return row;
  }

  /** Rescheduling only while SCHEDULED and before the start. */
  private assertChangeable(session: SessionRow, now: Date): void {
    if (session.status !== 'SCHEDULED') throw this.notScheduled(session);
    if (session.startsAt.getTime() <= now.getTime()) {
      throw new ConflictException({
        message:
          'This session has already started and can no longer be changed.',
        code: BookingErrorCode.SESSION_ALREADY_STARTED,
      });
    }
  }

  private requireProposal(session: SessionRow) {
    if (
      session.status !== 'SCHEDULED' ||
      !session.proposedStartsAt ||
      !session.proposedEndsAt ||
      !session.proposedById ||
      !session.proposedAt
    ) {
      throw new ConflictException({
        message: 'There is no open reschedule proposal for this session.',
        code: BookingErrorCode.NO_RESCHEDULE_PROPOSAL,
      });
    }
    return {
      startsAt: session.proposedStartsAt,
      endsAt: session.proposedEndsAt,
      timezone: session.proposedTimezone ?? session.timezone,
      proposedById: session.proposedById,
      proposedAt: session.proposedAt,
    };
  }

  private async clearProposal(
    userId: string,
    session: SessionRow,
    proposal: { proposedById: string; proposedAt: Date },
    now: Date,
  ): Promise<SessionDto> {
    const { count } = await this.prisma.learningSession.updateMany({
      where: {
        id: session.id,
        status: 'SCHEDULED',
        proposedById: proposal.proposedById,
        proposedAt: proposal.proposedAt,
      },
      data: NO_PROPOSAL,
    });
    if (count === 0) {
      throw new ConflictException({
        message: 'The proposal changed in the meantime. Please refresh.',
        code: BookingErrorCode.NO_RESCHEDULE_PROPOSAL,
      });
    }
    return this.get(userId, session.id, now);
  }

  /** A conditional update matched nothing: re-read and explain the current state. */
  private async refuseStale(
    userId: string,
    sessionId: string,
    now: Date,
  ): Promise<never> {
    const session = await this.findForParticipant(
      this.prisma,
      userId,
      sessionId,
    );
    if (session.status !== 'SCHEDULED') throw this.notScheduled(session);
    if (session.startsAt.getTime() <= now.getTime()) {
      throw new ConflictException({
        message: 'This session has already started.',
        code: BookingErrorCode.SESSION_ALREADY_STARTED,
      });
    }
    throw new ConflictException({
      message: 'The session changed in the meantime. Please refresh.',
      code: BookingErrorCode.RESCHEDULE_PENDING_FROM_OTHER,
    });
  }

  private disputed(): ConflictException {
    return new ConflictException({
      message:
        'A problem was reported for this session. An administrator has to decide first.',
      code: BookingErrorCode.SESSION_DISPUTED,
    });
  }

  private notScheduled(session: SessionRow): ConflictException {
    return new ConflictException({
      message: `This session is already ${session.status.toLowerCase()}.`,
      code: BookingErrorCode.SESSION_NOT_SCHEDULED,
    });
  }
}
