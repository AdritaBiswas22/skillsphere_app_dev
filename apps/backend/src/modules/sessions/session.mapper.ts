import type { Prisma } from '../../generated/prisma/client.js';
import type { DisputeOutcome } from '../admin/disputes/dto/disputes.dto.js';
import {
  ifResolutionLaunched,
  TEACHER_SHARE,
} from '../admin/disputes/resolution-launch.js';
import {
  ifLaunched,
  LAUNCHED,
  type SessionOutcome,
} from '../credits/launch.js';
import { creditPrice, teacherShareWhenCancelled } from '../credits/price.js';
import { splitHeld, type TeacherShare } from '../credits/settlement-split.js';
import { durationMinutes } from './booking-time.js';
import type { SessionDto } from './dto/sessions.dto.js';
import {
  BOOKING_SKILL_SELECT,
  PARTICIPANT_SELECT,
  toBookingSkill,
  toParticipant,
} from './participant.mapper.js';

export const SESSION_SELECT = {
  id: true,
  requestId: true,
  teacherId: true,
  learnerId: true,
  status: true,
  startsAt: true,
  endsAt: true,
  timezone: true,
  location: true,
  proposedStartsAt: true,
  proposedEndsAt: true,
  proposedTimezone: true,
  proposedById: true,
  proposedAt: true,
  cancelledById: true,
  cancelledAt: true,
  cancellationReason: true,
  completedById: true,
  completedAt: true,
  createdAt: true,
  skill: { select: BOOKING_SKILL_SELECT },
  teacher: { select: PARTICIPANT_SELECT },
  learner: { select: PARTICIPANT_SELECT },
  ...ifLaunched({
    creditCost: true,
    learnerConfirmedAt: true,
    teacherConfirmedAt: true,
    disputedAt: true,
    disputedById: true,
    disputeReason: true,
    reviews: { select: { reviewerId: true } },
  }),
  // The decision, never who made it (decision L).
  ...ifResolutionLaunched({
    disputeOutcome: true,
    disputeResolvedAt: true,
    disputeResolutionNote: true,
  }),
} as const satisfies Prisma.LearningSessionSelect;

export type SessionRow = Prisma.LearningSessionGetPayload<{
  select: typeof SESSION_SELECT;
}> &
  Partial<SessionOutcome> & {
    /** Unknown before the Phase 12 launch. */
    disputeOutcome?: DisputeOutcome | null;
    disputeResolvedAt?: Date | null;
    disputeResolutionNote?: string | null;
  };

/** Builds the session view for one participant, including what they may do now. */
export function toSessionDto(
  row: SessionRow,
  viewerId: string,
  now: Date = new Date(),
): SessionDto {
  const scheduled = row.status === 'SCHEDULED';
  const hasStarted = row.startsAt.getTime() <= now.getTime();
  const hasEnded = row.endsAt.getTime() <= now.getTime();
  const creditCost = Number(row.creditCost ?? 0);
  const proposal =
    row.proposedStartsAt &&
    row.proposedEndsAt &&
    row.proposedById &&
    row.proposedAt
      ? {
          startsAt: row.proposedStartsAt,
          endsAt: row.proposedEndsAt,
          durationMinutes: durationMinutes(
            row.proposedStartsAt,
            row.proposedEndsAt,
          ),
          creditCost:
            creditCost &&
            creditPrice({
              startsAt: row.proposedStartsAt,
              endsAt: row.proposedEndsAt,
            }),
          timezone: row.proposedTimezone ?? row.timezone,
          proposedBy: row.proposedById,
          proposedByMe: row.proposedById === viewerId,
          proposedAt: row.proposedAt,
        }
      : null;

  const teaching = row.teacherId === viewerId;
  const confirmed = {
    learner: Boolean(row.learnerConfirmedAt),
    teacher: Boolean(row.teacherConfirmedAt),
  };
  const confirmedByMe = teaching ? confirmed.teacher : confirmed.learner;
  const reportedByMe = row.disputedById === viewerId;
  const dispute = row.disputedAt
    ? {
        reportedByMe,
        reportedAt: row.disputedAt,
        // Written for the administrators, not for the other participant.
        reason: (reportedByMe && row.disputeReason) || null,
        decision:
          row.disputeOutcome && row.disputeResolvedAt
            ? {
                outcome: row.disputeOutcome,
                decidedAt: row.disputeResolvedAt,
                note: row.disputeResolutionNote ?? '',
              }
            : null,
      }
    : null;

  const canCancel = scheduled && !(LAUNCHED && hasStarted);
  /**
   * Who gets the credits (nobody, for a free session): the same calculation
   * as the settlement itself, on the credits a session holds (its cost).
   */
  const split = (teacherShare: TeacherShare) =>
    creditCost === 0 ? null : splitHeld(creditCost, teacherShare);
  const settlement = row.disputeOutcome
    ? // Decided by the SkillSphere team: the share the decision gave.
      split(TEACHER_SHARE[row.disputeOutcome])
    : row.status === 'COMPLETED'
      ? split(1)
      : row.cancelledAt &&
        split(
          teacherShareWhenCancelled(row, row.cancelledById, row.cancelledAt),
        );

  return {
    id: row.id,
    requestId: row.requestId,
    status: row.status,
    skill: toBookingSkill(row.skill),
    teacher: toParticipant(row.teacher),
    learner: toParticipant(row.learner),
    myRole: teaching ? 'TEACHER' : 'LEARNER',
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    durationMinutes: durationMinutes(row.startsAt, row.endsAt),
    creditCost,
    settlement,
    ifCancelledNow: canCancel
      ? split(teacherShareWhenCancelled(row, viewerId, now))
      : null,
    timezone: row.timezone,
    location: row.location,
    proposal,
    cancelledBy: row.cancelledById,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    completedBy: row.completedById,
    completedAt: row.completedAt,
    confirmedByMe,
    confirmedByOther: teaching ? confirmed.learner : confirmed.teacher,
    dispute,
    hasStarted,
    hasEnded,
    canCancel,
    canComplete: scheduled && hasEnded && !confirmedByMe && !dispute,
    canReview:
      LAUNCHED &&
      row.status === 'COMPLETED' &&
      !row.reviews?.some((review) => review.reviewerId === viewerId),
    canReportProblem: LAUNCHED && scheduled && hasStarted && !dispute,
    canProposeReschedule:
      scheduled && !hasStarted && (proposal === null || proposal.proposedByMe),
    canRespondToProposal:
      scheduled && !hasStarted && proposal !== null && !proposal.proposedByMe,
    canWithdrawProposal:
      scheduled && proposal !== null && proposal.proposedByMe,
    createdAt: row.createdAt,
  };
}
