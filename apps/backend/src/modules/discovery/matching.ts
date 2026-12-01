import { Prisma } from '../../generated/prisma/client.js';
import type { ProficiencyLevel } from '../../generated/prisma/client.js';
import { VISIBLE_STUDENT_SQL } from '../profiles/visibility.js';
import type {
  CardSkillDto,
  MatchDirection,
  MatchReasonDto,
} from './dto/discovery.dto.js';

/**
 * Student matching: transparent, deterministic, database-based.
 *
 * Points for a candidate C, seen by the viewer V:
 *   +10  per skill C teaches that V wants to learn            (exact skill)
 *   +6   per skill C wants to learn that V teaches            (reciprocal)
 *   +3   once, if both of the above exist                     (skill exchange)
 *   +0..3 per exact match: how far the teacher's level is above the
 *        learner's (Beginner 1 … Expert 4), capped at 3       (level fit)
 *   +2   per category where V wants to learn something and C teaches a
 *        different skill, at most 2 categories               (related)
 *   +1   same university                                      (small bonus)
 *
 * Only candidates sharing at least one exact skill or related category are
 * matches; the university alone never is. Ties: more exact "teaches what you
 * want" skills, then display name A-Z, then user id.
 *
 * The ranking runs in SQL (below); `explainMatch` recomputes the same points
 * in TypeScript to produce the human-readable reasons. Tests check that both
 * always agree. The number is a relevance score for ordering, never a
 * probability or a promise of compatibility.
 */
export const MATCH_POINTS = {
  theyTeach: 10,
  theyLearn: 6,
  mutual: 3,
  levelFitMax: 3,
  relatedCategory: 2,
  relatedCategoriesMax: 2,
  sameUniversity: 1,
} as const;

export const LEVEL_RANK: Record<ProficiencyLevel, number> = {
  BEGINNER: 1,
  INTERMEDIATE: 2,
  ADVANCED: 3,
  EXPERT: 4,
};

/** 0-3: how far the teacher's level is above the learner's. */
export function levelFit(
  teacher: ProficiencyLevel,
  learner: ProficiencyLevel,
): number {
  const gap = LEVEL_RANK[teacher] - LEVEL_RANK[learner];
  return Math.min(MATCH_POINTS.levelFitMax, Math.max(0, gap));
}

// ─────────────────────────────── SQL ranking ───────────────────────────────

/** A trusted integer constant inlined into SQL (never user input). */
const int = (value: number) => Prisma.raw(String(Math.trunc(value)));

const levelRank = (column: string) =>
  Prisma.raw(`(CASE ${column}::text
    WHEN 'BEGINNER' THEN 1 WHEN 'INTERMEDIATE' THEN 2
    WHEN 'ADVANCED' THEN 3 WHEN 'EXPERT' THEN 4 END)`);

const DIRECTION_FILTER: Record<MatchDirection, Prisma.Sql> = {
  ALL: Prisma.sql`(t.n IS NOT NULL OR l.n IS NOT NULL OR r.n IS NOT NULL)`,
  CAN_TEACH_ME: Prisma.sql`(t.n IS NOT NULL OR r.n IS NOT NULL)`,
  WANT_TO_LEARN_FROM_ME: Prisma.sql`(l.n IS NOT NULL)`,
};

/**
 * `WITH … scored AS (…)`: one row per matching candidate with its score.
 * Every value from outside (the viewer id) is a bound parameter; the only
 * inlined fragments are the constants above.
 */
export function scoredMatchesCte(
  viewerId: string,
  direction: MatchDirection,
): Prisma.Sql {
  const P = MATCH_POINTS;
  return Prisma.sql`
WITH viewer AS (
  SELECT university_id FROM users WHERE id = ${viewerId}::uuid
),
viewer_listings AS (
  SELECT us.skill_id, us.type::text AS type, s.category_id, ${levelRank('us.level')} AS lvl
  FROM user_skills us
  JOIN skills s ON s.id = us.skill_id
  JOIN skill_categories sc ON sc.id = s.category_id
  WHERE us.user_id = ${viewerId}::uuid AND s.is_active AND sc.is_active
),
candidates AS (
  SELECT u.id, u.university_id, p.display_name
  FROM users u
  JOIN profiles p ON p.user_id = u.id
  WHERE u.id <> ${viewerId}::uuid AND ${VISIBLE_STUDENT_SQL}
),
candidate_listings AS (
  SELECT us.user_id, us.skill_id, us.type::text AS type, s.category_id, ${levelRank('us.level')} AS lvl
  FROM user_skills us
  JOIN candidates c ON c.id = us.user_id
  JOIN skills s ON s.id = us.skill_id
  JOIN skill_categories sc ON sc.id = s.category_id
  WHERE s.is_active AND sc.is_active
),
they_teach AS (
  SELECT cl.user_id, COUNT(*)::int AS n,
         SUM(LEAST(${int(P.levelFitMax)}, GREATEST(0, cl.lvl - vl.lvl)))::int AS fit
  FROM candidate_listings cl
  JOIN viewer_listings vl ON vl.skill_id = cl.skill_id AND vl.type = 'LEARN'
  WHERE cl.type = 'TEACH'
  GROUP BY cl.user_id
),
they_learn AS (
  SELECT cl.user_id, COUNT(*)::int AS n,
         SUM(LEAST(${int(P.levelFitMax)}, GREATEST(0, vl.lvl - cl.lvl)))::int AS fit
  FROM candidate_listings cl
  JOIN viewer_listings vl ON vl.skill_id = cl.skill_id AND vl.type = 'TEACH'
  WHERE cl.type = 'LEARN'
  GROUP BY cl.user_id
),
related AS (
  SELECT cl.user_id, LEAST(${int(P.relatedCategoriesMax)}, COUNT(DISTINCT cl.category_id))::int AS n
  FROM candidate_listings cl
  WHERE cl.type = 'TEACH'
    AND cl.category_id IN (SELECT category_id FROM viewer_listings WHERE type = 'LEARN')
    AND cl.skill_id NOT IN (SELECT skill_id FROM viewer_listings WHERE type = 'LEARN')
  GROUP BY cl.user_id
),
scored AS (
  SELECT c.id, c.display_name,
         COALESCE(t.n, 0) AS teach_n,
         ( ${int(P.theyTeach)} * COALESCE(t.n, 0) + COALESCE(t.fit, 0)
         + ${int(P.theyLearn)} * COALESCE(l.n, 0) + COALESCE(l.fit, 0)
         + CASE WHEN t.n IS NOT NULL AND l.n IS NOT NULL THEN ${int(P.mutual)} ELSE 0 END
         + ${int(P.relatedCategory)} * COALESCE(r.n, 0)
         + CASE WHEN c.university_id IS NOT NULL
                 AND c.university_id = (SELECT university_id FROM viewer)
                THEN ${int(P.sameUniversity)} ELSE 0 END
         )::int AS score
  FROM candidates c
  LEFT JOIN they_teach t ON t.user_id = c.id
  LEFT JOIN they_learn l ON l.user_id = c.id
  LEFT JOIN related r ON r.user_id = c.id
  WHERE ${DIRECTION_FILTER[direction]}
)`;
}

/** Ranked page of candidate ids. */
export function matchPageSql(
  viewerId: string,
  direction: MatchDirection,
  take: number,
  skip: number,
): Prisma.Sql {
  return Prisma.sql`${scoredMatchesCte(viewerId, direction)}
SELECT id, score FROM scored
ORDER BY score DESC, teach_n DESC, lower(display_name) ASC, id ASC
LIMIT ${take} OFFSET ${skip}`;
}

export function matchCountSql(
  viewerId: string,
  direction: MatchDirection,
): Prisma.Sql {
  return Prisma.sql`${scoredMatchesCte(viewerId, direction)}
SELECT COUNT(*)::int AS total FROM scored`;
}

// ─────────────────────────────── Reasons ───────────────────────────────

/** One of the viewer's listings (offered skills only). */
export interface ViewerListing {
  skillId: string;
  name: string;
  type: 'TEACH' | 'LEARN';
  level: ProficiencyLevel;
  category: { id: string; name: string };
}

export interface MatchCandidate {
  universityId: string | null;
  universityName: string | null;
  teaching: CardSkillDto[];
  learning: CardSkillDto[];
}

export interface MatchExplanation {
  score: number;
  mutual: boolean;
  reasons: MatchReasonDto[];
}

/**
 * Same rules as the SQL, in TypeScript, producing the reasons shown to the
 * student. Returns score 0 and no reasons if the candidate is not a match.
 */
export function explainMatch(
  viewer: { universityId: string | null; listings: ViewerListing[] },
  candidate: MatchCandidate,
): MatchExplanation {
  const P = MATCH_POINTS;
  const wants = new Map(
    viewer.listings
      .filter((l) => l.type === 'LEARN')
      .map((l) => [l.skillId, l]),
  );
  const offers = new Map(
    viewer.listings
      .filter((l) => l.type === 'TEACH')
      .map((l) => [l.skillId, l]),
  );
  const wantedCategories = new Set(
    [...wants.values()].map((l) => l.category.id),
  );

  const teachReasons: (MatchReasonDto & { fit: number })[] = [];
  for (const skill of candidate.teaching) {
    const mine = wants.get(skill.skillId);
    if (!mine) continue;
    teachReasons.push({
      kind: 'CAN_TEACH_YOU',
      skill: { id: skill.skillId, name: skill.name },
      theirLevel: skill.level,
      yourLevel: mine.level,
      fit: levelFit(skill.level, mine.level),
    });
  }

  const learnReasons: (MatchReasonDto & { fit: number })[] = [];
  for (const skill of candidate.learning) {
    const mine = offers.get(skill.skillId);
    if (!mine) continue;
    learnReasons.push({
      kind: 'WANTS_TO_LEARN_FROM_YOU',
      skill: { id: skill.skillId, name: skill.name },
      theirLevel: skill.level,
      yourLevel: mine.level,
      fit: levelFit(mine.level, skill.level),
    });
  }

  const relatedByCategory = new Map<string, MatchReasonDto>();
  for (const skill of candidate.teaching) {
    if (!wantedCategories.has(skill.category.id) || wants.has(skill.skillId)) {
      continue;
    }
    const existing = relatedByCategory.get(skill.category.id);
    if (existing) existing.skills!.push(skill.name);
    else {
      relatedByCategory.set(skill.category.id, {
        kind: 'RELATED_CATEGORY',
        category: skill.category,
        skills: [skill.name],
      });
    }
  }
  const relatedReasons = [...relatedByCategory.values()]
    .sort((a, b) => a.category!.name.localeCompare(b.category!.name))
    .slice(0, P.relatedCategoriesMax);

  const isMatch =
    teachReasons.length > 0 ||
    learnReasons.length > 0 ||
    relatedReasons.length > 0;
  if (!isMatch) return { score: 0, mutual: false, reasons: [] };

  const sameUniversity =
    viewer.universityId !== null &&
    candidate.universityId === viewer.universityId;
  const mutual = teachReasons.length > 0 && learnReasons.length > 0;
  const fit = (list: { fit: number }[]) => list.reduce((s, r) => s + r.fit, 0);

  const score =
    P.theyTeach * teachReasons.length +
    fit(teachReasons) +
    P.theyLearn * learnReasons.length +
    fit(learnReasons) +
    (mutual ? P.mutual : 0) +
    P.relatedCategory * relatedReasons.length +
    (sameUniversity ? P.sameUniversity : 0);

  const byFitThenName = (
    a: { fit: number; skill?: { name: string } },
    b: { fit: number; skill?: { name: string } },
  ) => b.fit - a.fit || a.skill!.name.localeCompare(b.skill!.name);
  const strip = ({ fit: _fit, ...reason }: MatchReasonDto & { fit: number }) =>
    reason;

  return {
    score,
    mutual,
    reasons: [
      ...teachReasons.sort(byFitThenName).map(strip),
      ...learnReasons.sort(byFitThenName).map(strip),
      ...relatedReasons,
      ...(sameUniversity && candidate.universityName
        ? [
            {
              kind: 'SAME_UNIVERSITY' as const,
              university: candidate.universityName,
            },
          ]
        : []),
    ],
  };
}
