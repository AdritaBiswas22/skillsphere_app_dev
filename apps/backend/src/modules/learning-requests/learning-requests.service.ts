import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CreditsService } from '../credits/credits.service.js';
import { ifLaunched } from '../credits/launch.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { VISIBLE_STUDENT_WHERE } from '../profiles/visibility.js';
import { OFFERED_SKILL_WHERE } from '../skills/skill-listing.mapper.js';
import {
  hasOverlap,
  isOverlapViolation,
  isUniqueViolation,
  lockParticipants,
  sessionConflict,
} from '../sessions/booking-db.js';
import { sessionWindow } from '../sessions/booking-time.js';
import { BookingErrorCode } from '../sessions/booking.errors.js';
import { SESSION_SELECT, toSessionDto } from '../sessions/session.mapper.js';
import type {
  AcceptLearningRequestResultDto,
  CreateLearningRequestDto,
  LearningRequestDto,
  LearningRequestListQueryDto,
  LearningRequestPageDto,
  RejectLearningRequestDto,
} from './dto/learning-requests.dto.js';
import { REQUEST_SELECT, toRequestDto } from './learning-request.mapper.js';

/** A student may have at most this many PENDING requests out at once. */
export const MAX_PENDING_SENT_REQUESTS = 20;

/** An account that may take part in bookings: an active, verified student (hidden allowed). */
const ELIGIBLE_STUDENT = {
  role: 'STUDENT',
  status: 'ACTIVE',
  emailVerifiedAt: { not: null },
} as const satisfies Prisma.UserWhereInput;

/**
 * Learning requests: "please teach me <skill> at <time>".
 * Lifecycle (only these transitions, each a conditional update, so concurrent
 * calls can't both win): PENDING -> ACCEPTED (recipient; books the session in
 * the same transaction) | REJECTED (recipient) | CANCELLED (requester).
 */
@Injectable()
export class LearningRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: NotificationEvents,
    private readonly credits: CreditsService,
  ) {}

  async create(
    requesterId: string,
    dto: CreateLearningRequestDto,
    now: Date = new Date(),
  ): Promise<LearningRequestDto> {
    if (dto.recipientId === requesterId) {
      throw new BadRequestException({
        message: "You can't send a learning request to yourself.",
        code: BookingErrorCode.CANNOT_REQUEST_SELF,
      });
    }
    const window = sessionWindow(dto.startsAt, dto.durationMinutes, now);

    // The requester: any eligible student, including hidden ones (approved rule).
    const requester = await this.prisma.user.findFirst({
      where: { id: requesterId, ...ELIGIBLE_STUDENT },
      select: { id: true },
    });
    if (!requester) {
      throw new ForbiddenException({
        message: 'Only active, verified students can send learning requests.',
        code: BookingErrorCode.STUDENT_NOT_ELIGIBLE,
      });
    }

    // The recipient must pass the public visibility rule; unknown, hidden and
    // ineligible accounts get the same answer.
    const recipient = await this.prisma.user.findFirst({
      where: { AND: [VISIBLE_STUDENT_WHERE, { id: dto.recipientId }] },
      select: { id: true },
    });
    if (!recipient) {
      throw new NotFoundException({
        message: "This student isn't available for learning requests.",
        code: BookingErrorCode.RECIPIENT_NOT_AVAILABLE,
      });
    }

    const teaches = await this.prisma.userSkill.findFirst({
      where: {
        userId: dto.recipientId,
        skillId: dto.skillId,
        type: 'TEACH',
        skill: OFFERED_SKILL_WHERE,
      },
      select: { id: true },
    });
    if (!teaches) {
      throw new BadRequestException({
        message: "This student doesn't teach that skill.",
        code: BookingErrorCode.SKILL_NOT_TAUGHT,
      });
    }

    const [pendingSent, duplicate] = await Promise.all([
      this.prisma.learningRequest.count({
        where: { requesterId, status: 'PENDING' },
      }),
      this.prisma.learningRequest.findFirst({
        where: {
          requesterId,
          recipientId: dto.recipientId,
          skillId: dto.skillId,
          status: 'PENDING',
        },
        select: { id: true },
      }),
    ]);
    if (duplicate) throw this.alreadyPending();
    if (pendingSent >= MAX_PENDING_SENT_REQUESTS) {
      throw new ConflictException({
        message: `You can have at most ${MAX_PENDING_SENT_REQUESTS} pending requests. Wait for answers or cancel one first.`,
        code: BookingErrorCode.PENDING_REQUEST_LIMIT,
      });
    }

    // The requester's own calendar (the recipient's is only checked when they
    // accept, so their busy times are never revealed to strangers).
    const busy = await this.prisma.learningSession.findFirst({
      where: {
        status: 'SCHEDULED',
        OR: [{ teacherId: requesterId }, { learnerId: requesterId }],
        startsAt: { lt: window.endsAt },
        endsAt: { gt: window.startsAt },
      },
      select: { id: true },
    });
    if (busy) throw sessionConflict('You already have a session at that time.');

    try {
      const row = await this.prisma.learningRequest.create({
        data: {
          requesterId,
          recipientId: dto.recipientId,
          skillId: dto.skillId,
          proposedStartsAt: window.startsAt,
          proposedEndsAt: window.endsAt,
          timezone: dto.timezone,
          location: dto.location ?? null,
          message: dto.message ?? null,
        },
        select: REQUEST_SELECT,
      });
      const request = toRequestDto(row, requesterId, now);
      await this.events.requestReceived(request);
      return request;
    } catch (error) {
      // The partial unique index is the real guard (also against two parallel sends).
      if (isUniqueViolation(error)) throw this.alreadyPending();
      throw error;
    }
  }

  async listReceived(
    userId: string,
    query: LearningRequestListQueryDto,
    now = new Date(),
  ) {
    return this.list({ recipientId: userId }, userId, query, now);
  }

  async listSent(
    userId: string,
    query: LearningRequestListQueryDto,
    now = new Date(),
  ) {
    return this.list({ requesterId: userId }, userId, query, now);
  }

  async get(
    userId: string,
    requestId: string,
    now = new Date(),
  ): Promise<LearningRequestDto> {
    const row = await this.findForParticipant(this.prisma, userId, requestId);
    return toRequestDto(row, userId, now);
  }

  /**
   * Accepts a received request and books the session - atomically:
   * the request becomes ACCEPTED and the session is created in ONE transaction,
   * after locking both students' calendars, checking for overlaps and holding
   * the learner's credits (requests from before the launch are free). Any
   * failure rolls everything back (the request stays PENDING).
   */
  async accept(
    userId: string,
    requestId: string,
    now: Date = new Date(),
  ): Promise<AcceptLearningRequestResultDto> {
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // Conditional update: only the recipient, only while PENDING. A second
        // concurrent accept waits for this row lock, then matches 0 rows.
        const { count } = await tx.learningRequest.updateMany({
          where: { id: requestId, recipientId: userId, status: 'PENDING' },
          data: { status: 'ACCEPTED', respondedAt: now },
        });
        if (count === 0)
          await this.explainRefusal(tx, userId, requestId, 'accept');

        const request = await tx.learningRequest.findUniqueOrThrow({
          where: { id: requestId },
          select: {
            requesterId: true,
            recipientId: true,
            skillId: true,
            proposedStartsAt: true,
            proposedEndsAt: true,
            timezone: true,
            location: true,
          },
        });

        if (request.proposedStartsAt.getTime() <= now.getTime()) {
          throw new ConflictException({
            message:
              'The proposed time has already passed. You can reject this request instead.',
            code: BookingErrorCode.REQUEST_TIME_PASSED,
          });
        }
        const learnerStillEligible = await tx.user.findFirst({
          where: { id: request.requesterId, ...ELIGIBLE_STUDENT },
          select: { id: true },
        });
        if (!learnerStillEligible) {
          throw new ConflictException({
            message: 'This student can no longer take part in sessions.',
            code: BookingErrorCode.PARTICIPANT_UNAVAILABLE,
          });
        }

        await lockParticipants(tx, request.requesterId, request.recipientId);
        const window = {
          startsAt: request.proposedStartsAt,
          endsAt: request.proposedEndsAt,
        };
        if (
          await hasOverlap(
            tx,
            [request.requesterId, request.recipientId],
            window,
          )
        ) {
          throw sessionConflict(
            'This time now overlaps another scheduled session for you or the requester.',
          );
        }

        const cost = await this.credits.sessionCost(tx, requestId, window);
        const session = await tx.learningSession.create({
          data: {
            requestId,
            teacherId: request.recipientId,
            learnerId: request.requesterId,
            skillId: request.skillId,
            startsAt: request.proposedStartsAt,
            endsAt: request.proposedEndsAt,
            timezone: request.timezone,
            location: request.location,
            ...ifLaunched({ creditCost: cost }),
          },
          select: SESSION_SELECT,
        });
        await this.credits.hold(tx, session, cost, `book:${session.id}`);
        const updated = await tx.learningRequest.findUniqueOrThrow({
          where: { id: requestId },
          select: REQUEST_SELECT,
        });
        return {
          request: toRequestDto(updated, userId, now),
          session: toSessionDto(session, userId, now),
        };
      });
      await this.events.requestAccepted(result.request, result.session);
      return result;
    } catch (error) {
      // Database backstops: the overlap trigger and the unique request_id.
      if (isOverlapViolation(error)) throw sessionConflict();
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          message: 'This request was already accepted.',
          code: BookingErrorCode.REQUEST_NOT_PENDING,
        });
      }
      throw error;
    }
  }

  async reject(
    userId: string,
    requestId: string,
    dto: RejectLearningRequestDto,
    now: Date = new Date(),
  ): Promise<LearningRequestDto> {
    const { count } = await this.prisma.learningRequest.updateMany({
      where: { id: requestId, recipientId: userId, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        respondedAt: now,
        responseMessage: dto.reason ?? null,
      },
    });
    if (count === 0)
      await this.explainRefusal(this.prisma, userId, requestId, 'reject');
    const request = await this.get(userId, requestId, now);
    await this.events.requestDeclined(request);
    return request;
  }

  async cancel(
    userId: string,
    requestId: string,
    now: Date = new Date(),
  ): Promise<LearningRequestDto> {
    const { count } = await this.prisma.learningRequest.updateMany({
      where: { id: requestId, requesterId: userId, status: 'PENDING' },
      data: { status: 'CANCELLED', cancelledAt: now },
    });
    if (count === 0)
      await this.explainRefusal(this.prisma, userId, requestId, 'cancel');
    const request = await this.get(userId, requestId, now);
    this.events.requestWithdrawn(request);
    return request;
  }

  // ─────────────────────────────── helpers ───────────────────────────────

  private async list(
    where: Prisma.LearningRequestWhereInput,
    userId: string,
    query: LearningRequestListQueryDto,
    now: Date,
  ): Promise<LearningRequestPageDto> {
    const filter: Prisma.LearningRequestWhereInput = {
      ...where,
      ...(query.status ? { status: query.status } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.learningRequest.count({ where: filter }),
      this.prisma.learningRequest.findMany({
        where: filter,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: REQUEST_SELECT,
      }),
    ]);
    return {
      items: rows.map((row) => toRequestDto(row, userId, now)),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  /** Only the two participants can see a request; anyone else gets the same 404 as a missing id. */
  private async findForParticipant(
    db: Prisma.TransactionClient | PrismaService,
    userId: string,
    requestId: string,
  ) {
    const row = await db.learningRequest.findFirst({
      where: {
        id: requestId,
        OR: [{ requesterId: userId }, { recipientId: userId }],
      },
      select: REQUEST_SELECT,
    });
    if (!row) throw this.notFound();
    return row;
  }

  /** Called when a conditional update matched nothing: says exactly why (never leaks to outsiders). */
  private async explainRefusal(
    db: Prisma.TransactionClient | PrismaService,
    userId: string,
    requestId: string,
    action: 'accept' | 'reject' | 'cancel',
  ): Promise<never> {
    const row = await this.findForParticipant(db, userId, requestId);
    if (action === 'cancel' && row.requesterId !== userId) {
      throw new ForbiddenException({
        message: 'Only the student who sent the request can cancel it.',
        code: BookingErrorCode.NOT_REQUEST_REQUESTER,
      });
    }
    if (action !== 'cancel' && row.recipientId !== userId) {
      throw new ForbiddenException({
        message: `Only the student who received the request can ${action} it.`,
        code: BookingErrorCode.NOT_REQUEST_RECIPIENT,
      });
    }
    throw new ConflictException({
      message: `This request is already ${row.status.toLowerCase()}.`,
      code: BookingErrorCode.REQUEST_NOT_PENDING,
    });
  }

  private alreadyPending(): ConflictException {
    return new ConflictException({
      message:
        'You already have a pending request to this student for this skill.',
      code: BookingErrorCode.REQUEST_ALREADY_PENDING,
    });
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      message: 'Learning request not found.',
      code: BookingErrorCode.LEARNING_REQUEST_NOT_FOUND,
    });
  }
}
