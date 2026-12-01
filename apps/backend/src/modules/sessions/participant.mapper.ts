import type { Prisma } from '../../generated/prisma/client.js';
import type {
  BookingSkillDto,
  ParticipantDto,
} from './dto/booking-common.dto.js';

/**
 * Public card of a participant. Private columns (email, legal names, status,
 * settings ...) are never selected. Participants always see each other's card
 * once they share a request or session, even if one later hides their profile.
 */
export const PARTICIPANT_SELECT = {
  id: true,
  university: { select: { name: true, shortName: true } },
  profile: { select: { displayName: true, avatarUrl: true, headline: true } },
} as const satisfies Prisma.UserSelect;

export const BOOKING_SKILL_SELECT = {
  id: true,
  name: true,
  category: { select: { id: true, name: true } },
} as const satisfies Prisma.SkillSelect;

type ParticipantRow = Prisma.UserGetPayload<{
  select: typeof PARTICIPANT_SELECT;
}>;
type SkillRow = Prisma.SkillGetPayload<{ select: typeof BOOKING_SKILL_SELECT }>;

export function toParticipant(row: ParticipantRow): ParticipantDto {
  return {
    userId: row.id,
    displayName: row.profile?.displayName ?? 'Student',
    avatarUrl: row.profile?.avatarUrl ?? null,
    headline: row.profile?.headline ?? null,
    university: row.university
      ? { name: row.university.name, shortName: row.university.shortName }
      : null,
  };
}

export function toBookingSkill(row: SkillRow): BookingSkillDto {
  return { id: row.id, name: row.name, category: row.category };
}
