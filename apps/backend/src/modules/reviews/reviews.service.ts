import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import { VISIBLE_STUDENT_WHERE } from '../profiles/visibility.js';
import { BookingErrorCode } from '../sessions/booking.errors.js';
import {
  PARTICIPANT_SELECT,
  toParticipant,
} from '../sessions/participant.mapper.js';
import { SessionsService } from '../sessions/sessions.service.js';
import type {
  CreateReviewDto,
  ReviewDto,
  ReviewListQueryDto,
  ReviewPageDto,
} from './dto/reviews.dto.js';

type ReviewRow = Omit<ReviewDto, 'reviewer'> & { reviewerId: string };

/**
 * Public reviews: the participants of a completed session rate each other, once.
 * There is no way to change or delete a review. The database enforces all of
 * this as well (see docs/phase-11/DATABASE_DESIGN.md).
 *
 * Raw SQL, because Prisma only knows the table after the Phase 11 launch.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly profiles: ProfilesService,
  ) {}

  async create(
    userId: string,
    sessionId: string,
    dto: CreateReviewDto,
  ): Promise<ReviewDto> {
    const session = await this.sessions.get(userId, sessionId); // Participants only.
    if (session.status !== 'COMPLETED') {
      throw new ConflictException({
        message: 'You can write a review when the session is completed.',
        code: BookingErrorCode.SESSION_NOT_COMPLETED,
      });
    }
    const reviewee =
      session.myRole === 'TEACHER' ? session.learner : session.teacher;
    const rows = await this.prisma.$queryRaw<ReviewRow[]>`
      INSERT INTO reviews (id, session_id, reviewer_id, reviewee_id, rating, comment)
      VALUES (uuidv7(), ${sessionId}::uuid, ${userId}::uuid,
              ${reviewee.userId}::uuid, ${dto.rating}, ${dto.comment ?? null})
      ON CONFLICT (session_id, reviewer_id) DO NOTHING
      RETURNING id, rating, comment, created_at AS "createdAt",
                reviewer_id AS "reviewerId"`;
    if (rows.length === 0) {
      throw new ConflictException({
        message: 'You already reviewed this session.',
        code: BookingErrorCode.ALREADY_REVIEWED,
      });
    }
    return (await this.withReviewers(rows))[0];
  }

  /** The reviews a student received. Visible to whoever can see the profile. */
  async listReceived(
    viewerId: string,
    userId: string,
    { page, pageSize }: ReviewListQueryDto,
  ): Promise<ReviewPageDto> {
    await this.profiles.getPublicProfile(viewerId, userId); // 404 if hidden.
    const [[summary], rows] = await Promise.all([
      this.prisma.$queryRaw<{ total: number; averageRating: number | null }[]>`
        SELECT COUNT(*)::int AS total,
               ROUND(AVG(rating), 1)::float8 AS "averageRating"
          FROM reviews WHERE reviewee_id = ${userId}::uuid`,
      this.prisma.$queryRaw<ReviewRow[]>`
        SELECT id, rating, comment, created_at AS "createdAt",
               reviewer_id AS "reviewerId"
          FROM reviews WHERE reviewee_id = ${userId}::uuid
         ORDER BY created_at DESC, id DESC
         LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    ]);
    return {
      ...summary,
      items: await this.withReviewers(rows),
      page,
      pageSize,
      totalPages: Math.ceil(summary.total / pageSize),
    };
  }

  /** Adds the writers' public cards. Hidden and inactive students stay anonymous. */
  private async withReviewers(rows: ReviewRow[]): Promise<ReviewDto[]> {
    const ids = rows.map((row) => row.reviewerId);
    const users = await this.prisma.user.findMany({
      where: { AND: [VISIBLE_STUDENT_WHERE, { id: { in: ids } }] },
      select: PARTICIPANT_SELECT,
    });
    const byId = new Map(users.map((user) => [user.id, toParticipant(user)]));
    return rows.map(({ reviewerId, ...review }) => ({
      ...review,
      reviewer: byId.get(reviewerId) ?? null,
    }));
  }
}
