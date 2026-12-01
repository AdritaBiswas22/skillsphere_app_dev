/** Machine-readable error codes returned in the `code` field by the skills endpoints. */
export const SkillsErrorCode = {
  /** The skill does not exist or is no longer offered (inactive skill or category). */
  SKILL_NOT_FOUND: 'SKILL_NOT_FOUND',
  /** You already listed this skill with the same type (TEACH or LEARN). */
  SKILL_ALREADY_LISTED: 'SKILL_ALREADY_LISTED',
  /** The listing does not exist or belongs to someone else. */
  LISTING_NOT_FOUND: 'LISTING_NOT_FOUND',
  /** You reached the maximum number of skill listings. */
  LISTING_LIMIT_REACHED: 'LISTING_LIMIT_REACHED',
} as const;

/** Upper bound on listings per student (teach + learn), to keep profiles meaningful and payloads small. */
export const MAX_LISTINGS_PER_USER = 50;
