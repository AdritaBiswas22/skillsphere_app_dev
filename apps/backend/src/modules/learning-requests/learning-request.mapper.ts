import type { Prisma } from '../../generated/prisma/client.js';
import { ifLaunched } from '../credits/launch.js';
import { creditPrice } from '../credits/price.js';
import { durationMinutes } from '../sessions/booking-time.js';
import {
  BOOKING_SKILL_SELECT,
  PARTICIPANT_SELECT,
  toBookingSkill,
  toParticipant,
} from '../sessions/participant.mapper.js';
import type { LearningRequestDto } from './dto/learning-requests.dto.js';

export const REQUEST_SELECT = {
  id: true,
  requesterId: true,
  recipientId: true,
  status: true,
  message: true,
  proposedStartsAt: true,
  proposedEndsAt: true,
  timezone: true,
  location: true,
  responseMessage: true,
  respondedAt: true,
  cancelledAt: true,
  createdAt: true,
  skill: { select: BOOKING_SKILL_SELECT },
  requester: { select: PARTICIPANT_SELECT },
  recipient: { select: PARTICIPANT_SELECT },
  session: { select: { id: true } },
  ...ifLaunched({ usesCredits: true }),
} as const satisfies Prisma.LearningRequestSelect;

export type RequestRow = Prisma.LearningRequestGetPayload<{
  select: typeof REQUEST_SELECT;
}> & { usesCredits?: boolean };

/** The request as seen by one of its two participants, with the actions they may take. */
export function toRequestDto(
  row: RequestRow,
  viewerId: string,
  now: Date = new Date(),
): LearningRequestDto {
  const isRecipient = row.recipientId === viewerId;
  const pending = row.status === 'PENDING';
  const isExpired = pending && row.proposedStartsAt.getTime() <= now.getTime();
  return {
    id: row.id,
    status: row.status,
    myRole: isRecipient ? 'RECIPIENT' : 'REQUESTER',
    skill: toBookingSkill(row.skill),
    requester: toParticipant(row.requester),
    recipient: toParticipant(row.recipient),
    message: row.message,
    proposedStartsAt: row.proposedStartsAt,
    proposedEndsAt: row.proposedEndsAt,
    durationMinutes: durationMinutes(row.proposedStartsAt, row.proposedEndsAt),
    creditCost: row.usesCredits
      ? creditPrice({
          startsAt: row.proposedStartsAt,
          endsAt: row.proposedEndsAt,
        })
      : 0,
    timezone: row.timezone,
    location: row.location,
    responseMessage: row.responseMessage,
    respondedAt: row.respondedAt,
    cancelledAt: row.cancelledAt,
    sessionId: row.session?.id ?? null,
    isExpired,
    canAccept: isRecipient && pending && !isExpired,
    canReject: isRecipient && pending,
    canCancel: !isRecipient && pending,
    createdAt: row.createdAt,
  };
}
