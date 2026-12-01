import type { Prisma } from '../../generated/prisma/client.js';
import type { SkillDto, SkillListingDto } from './dto/skills.dto.js';

/** Skills that are still offered: active, in an active category. */
export const OFFERED_SKILL_WHERE = {
  isActive: true,
  category: { isActive: true },
} as const satisfies Prisma.SkillWhereInput;

/** The skill fields the API exposes (never internal flags). */
export const SKILL_SELECT = {
  id: true,
  name: true,
  slug: true,
  description: true,
  category: { select: { id: true, name: true, slug: true } },
} as const satisfies Prisma.SkillSelect;

/** The listing fields the API exposes. */
export const LISTING_SELECT = {
  id: true,
  type: true,
  level: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  skill: { select: SKILL_SELECT },
} as const satisfies Prisma.UserSkillSelect;

type ListingRow = Prisma.UserSkillGetPayload<{ select: typeof LISTING_SELECT }>;

/** Splits listings into teaching / learning, sorted by skill name. */
export function groupListings(rows: ListingRow[]): {
  teaching: SkillListingDto[];
  learning: SkillListingDto[];
} {
  const sorted = [...rows].sort((a, b) =>
    a.skill.name.localeCompare(b.skill.name),
  );
  return {
    teaching: sorted.filter((r) => r.type === 'TEACH'),
    learning: sorted.filter((r) => r.type === 'LEARN'),
  };
}

export type { SkillDto };
