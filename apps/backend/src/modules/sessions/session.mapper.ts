import type { Prisma } from '../../generated/prisma/client.js';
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
} as const satisfies Prisma.LearningSessionSelect;

export type SessionRow = Prisma.LearningSessionGetPayload<{
  select: typeof SESSION_SELECT;
}>;

/** Builds the session view for one participant, including what they may do now. */
export function toSessionDto(
  row: SessionRow,
  viewerId: string,
  now: Date = new Date(),
): SessionDto {
  const scheduled = row.status === 'SCHEDULED';
  const hasStarted = row.startsAt.getTime() <= now.getTime();
  const hasEnded = row.endsAt.getTime() <= now.getTime();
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
          timezone: row.proposedTimezone ?? row.timezone,
          proposedBy: row.proposedById,
          proposedByMe: row.proposedById === viewerId,
          proposedAt: row.proposedAt,
        }
      : null;

  return {
    id: row.id,
    requestId: row.requestId,
    status: row.status,
    skill: toBookingSkill(row.skill),
    teacher: toParticipant(row.teacher),
    learner: toParticipant(row.learner),
    myRole: row.teacherId === viewerId ? 'TEACHER' : 'LEARNER',
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    durationMinutes: durationMinutes(row.startsAt, row.endsAt),
    timezone: row.timezone,
    location: row.location,
    proposal,
    cancelledBy: row.cancelledById,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    completedBy: row.completedById,
    completedAt: row.completedAt,
    hasStarted,
    hasEnded,
    canCancel: scheduled,
    canComplete: scheduled && hasEnded,
    canProposeReschedule:
      scheduled && !hasStarted && (proposal === null || proposal.proposedByMe),
    canRespondToProposal:
      scheduled && !hasStarted && proposal !== null && !proposal.proposedByMe,
    canWithdrawProposal:
      scheduled && proposal !== null && proposal.proposedByMe,
    createdAt: row.createdAt,
  };
}
