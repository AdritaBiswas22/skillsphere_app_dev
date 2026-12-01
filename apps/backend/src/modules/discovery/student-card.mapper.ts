import type { Prisma } from '../../generated/prisma/client.js';
import { OFFERED_SKILL_WHERE } from '../skills/skill-listing.mapper.js';
import type { CardSkillDto, StudentCardDto } from './dto/discovery.dto.js';

/**
 * Exactly the columns a discovery card needs. Private columns (email, legal
 * names, status, settings, password hash ...) are never selected, so they
 * cannot leak.
 */
export const CARD_SELECT = {
  id: true,
  universityId: true,
  university: { select: { name: true, shortName: true } },
  profile: {
    select: {
      displayName: true,
      headline: true,
      avatarUrl: true,
      fieldOfStudy: true,
      studyLevel: true,
      yearOfStudy: true,
    },
  },
  skills: {
    where: { skill: OFFERED_SKILL_WHERE },
    orderBy: [{ skill: { name: 'asc' } }],
    select: {
      type: true,
      level: true,
      skill: {
        select: {
          id: true,
          name: true,
          category: { select: { id: true, name: true } },
        },
      },
    },
  },
} as const satisfies Prisma.UserSelect;

export type CardRow = Prisma.UserGetPayload<{ select: typeof CARD_SELECT }>;

function toSkill(listing: CardRow['skills'][number]): CardSkillDto {
  return {
    skillId: listing.skill.id,
    name: listing.skill.name,
    level: listing.level,
    category: listing.skill.category,
  };
}

/** Builds the public card field by field (allowlist). */
export function toStudentCard(row: CardRow): StudentCardDto {
  const p = row.profile;
  return {
    userId: row.id,
    displayName: p?.displayName ?? '',
    headline: p?.headline ?? null,
    avatarUrl: p?.avatarUrl ?? null,
    fieldOfStudy: p?.fieldOfStudy ?? null,
    studyLevel: p?.studyLevel ?? null,
    yearOfStudy: p?.yearOfStudy ?? null,
    university: row.university
      ? { name: row.university.name, shortName: row.university.shortName }
      : null,
    teaching: row.skills.filter((l) => l.type === 'TEACH').map(toSkill),
    learning: row.skills.filter((l) => l.type === 'LEARN').map(toSkill),
  };
}
