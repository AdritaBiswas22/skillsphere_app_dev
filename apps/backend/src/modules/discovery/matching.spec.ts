import type { ProficiencyLevel } from '../../generated/prisma/client.js';
import type { CardSkillDto } from './dto/discovery.dto.js';
import {
  explainMatch,
  levelFit,
  MATCH_POINTS,
  matchCountSql,
  matchPageSql,
  type ViewerListing,
} from './matching.js';

const TECH = { id: 'cat-tech', name: 'Programming' };
const DATA = { id: 'cat-data', name: 'Data' };
const LANG = { id: 'cat-lang', name: 'Languages' };

const mine = (
  name: string,
  type: 'TEACH' | 'LEARN',
  level: ProficiencyLevel,
  category = TECH,
): ViewerListing => ({ skillId: name, name, type, level, category });

const theirs = (
  name: string,
  level: ProficiencyLevel,
  category = TECH,
): CardSkillDto => ({ skillId: name, name, level, category });

const candidate = (
  teaching: CardSkillDto[] = [],
  learning: CardSkillDto[] = [],
  universityId: string | null = 'uni-b',
) => ({
  universityId,
  universityName: universityId ? 'Some University' : null,
  teaching,
  learning,
});

describe('levelFit', () => {
  it('rewards a teacher above the learner, capped at 3, never negative', () => {
    expect(levelFit('EXPERT', 'BEGINNER')).toBe(3);
    expect(levelFit('ADVANCED', 'BEGINNER')).toBe(2);
    expect(levelFit('INTERMEDIATE', 'INTERMEDIATE')).toBe(0);
    expect(levelFit('BEGINNER', 'EXPERT')).toBe(0);
  });
});

describe('explainMatch', () => {
  const viewer = {
    universityId: 'uni-a',
    listings: [
      mine('Python', 'LEARN', 'BEGINNER'),
      mine('Spanish', 'LEARN', 'INTERMEDIATE', LANG),
      mine('Calculus', 'TEACH', 'EXPERT', DATA),
    ],
  };

  it('scores a student who teaches what you want to learn (with level fit)', () => {
    const result = explainMatch(
      viewer,
      candidate([theirs('Python', 'ADVANCED')]),
    );
    expect(result.score).toBe(MATCH_POINTS.theyTeach + 2);
    expect(result.mutual).toBe(false);
    expect(result.reasons).toEqual([
      {
        kind: 'CAN_TEACH_YOU',
        skill: { id: 'Python', name: 'Python' },
        theirLevel: 'ADVANCED',
        yourLevel: 'BEGINNER',
      },
    ]);
  });

  it('scores reciprocal interest: they want to learn what you teach', () => {
    const result = explainMatch(
      viewer,
      candidate([], [theirs('Calculus', 'BEGINNER', DATA)]),
    );
    expect(result.score).toBe(MATCH_POINTS.theyLearn + 3);
    expect(result.reasons[0]).toMatchObject({
      kind: 'WANTS_TO_LEARN_FROM_YOU',
      skill: { name: 'Calculus' },
      theirLevel: 'BEGINNER',
      yourLevel: 'EXPERT',
    });
  });

  it('adds the exchange bonus once when both directions exist', () => {
    const result = explainMatch(
      viewer,
      candidate(
        [theirs('Python', 'BEGINNER'), theirs('Spanish', 'INTERMEDIATE', LANG)],
        [theirs('Calculus', 'EXPERT', DATA)],
      ),
    );
    // 2 x teach (no level fit) + 1 x learn (no level fit) + exchange bonus
    expect(result.score).toBe(
      2 * MATCH_POINTS.theyTeach + MATCH_POINTS.theyLearn + MATCH_POINTS.mutual,
    );
    expect(result.mutual).toBe(true);
    expect(result.reasons.map((r) => r.kind)).toEqual([
      'CAN_TEACH_YOU',
      'CAN_TEACH_YOU',
      'WANTS_TO_LEARN_FROM_YOU',
    ]);
  });

  it('counts related categories (different skill, same category), at most 2', () => {
    const viewer3 = {
      universityId: null,
      listings: [
        mine('Python', 'LEARN', 'BEGINNER', TECH),
        mine('Statistics', 'LEARN', 'BEGINNER', DATA),
        mine('Spanish', 'LEARN', 'BEGINNER', LANG),
      ],
    };
    const result = explainMatch(
      viewer3,
      candidate([
        theirs('Rust', 'EXPERT', TECH),
        theirs('Go', 'EXPERT', TECH),
        theirs('SQL', 'EXPERT', DATA),
        theirs('French', 'EXPERT', LANG),
      ]),
    );
    expect(result.score).toBe(2 * MATCH_POINTS.relatedCategory);
    expect(result.reasons).toEqual([
      { kind: 'RELATED_CATEGORY', category: DATA, skills: ['SQL'] },
      { kind: 'RELATED_CATEGORY', category: LANG, skills: ['French'] },
    ]);
  });

  it('does not count the wanted skill itself as "related"', () => {
    const result = explainMatch(
      viewer,
      candidate([theirs('Python', 'BEGINNER')]),
    );
    expect(result.reasons.map((r) => r.kind)).toEqual(['CAN_TEACH_YOU']);
  });

  it('adds the same-university bonus only to real matches', () => {
    const same = explainMatch(
      viewer,
      candidate([theirs('Python', 'BEGINNER')], [], 'uni-a'),
    );
    expect(same.score).toBe(
      MATCH_POINTS.theyTeach + MATCH_POINTS.sameUniversity,
    );
    expect(same.reasons.at(-1)).toEqual({
      kind: 'SAME_UNIVERSITY',
      university: 'Some University',
    });

    const onlyUniversity = explainMatch(
      viewer,
      candidate(
        [theirs('Guitar', 'EXPERT', { id: 'm', name: 'Music' })],
        [],
        'uni-a',
      ),
    );
    expect(onlyUniversity).toEqual({ score: 0, mutual: false, reasons: [] });
  });

  it('a student who only shares a learning interest is not a match', () => {
    const result = explainMatch(
      viewer,
      candidate([], [theirs('Python', 'BEGINNER')]),
    );
    expect(result.score).toBe(0);
  });

  it('orders reasons by level fit, then name', () => {
    const viewer2 = {
      universityId: null,
      listings: [
        mine('A', 'LEARN', 'BEGINNER'),
        mine('B', 'LEARN', 'BEGINNER'),
      ],
    };
    const result = explainMatch(
      viewer2,
      candidate([theirs('A', 'INTERMEDIATE'), theirs('B', 'EXPERT')]),
    );
    expect(result.reasons.map((r) => r.skill?.name)).toEqual(['B', 'A']);
  });
});

describe('matching SQL', () => {
  const viewerId = '01900000-0000-7000-8000-000000000001';

  it('binds the viewer id and paging as parameters (never inlined)', () => {
    const page = matchPageSql(viewerId, 'ALL', 20, 40);
    expect(page.sql).not.toContain(viewerId);
    expect(page.values).toContain(viewerId);
    expect(page.values).toEqual(expect.arrayContaining([20, 40]));
    expect(page.sql).toContain(
      'ORDER BY score DESC, teach_n DESC, lower(display_name) ASC, id ASC',
    );
  });

  it('applies the shared visibility rule and excludes the viewer', () => {
    const sql = matchCountSql(viewerId, 'ALL').sql;
    expect(sql).toContain("u.role = 'STUDENT'");
    expect(sql).toContain("u.status = 'ACTIVE'");
    expect(sql).toContain('u.email_verified_at IS NOT NULL');
    expect(sql).toContain('p.is_discoverable = true');
    // `.text` is the PostgreSQL form with numbered placeholders.
    expect(matchCountSql(viewerId, 'ALL').text).toMatch(/u\.id <> \$\d+::uuid/);
  });

  it('filters by direction', () => {
    expect(matchCountSql(viewerId, 'CAN_TEACH_ME').sql).toContain(
      '(t.n IS NOT NULL OR r.n IS NOT NULL)',
    );
    expect(matchCountSql(viewerId, 'WANT_TO_LEARN_FROM_ME').sql).toContain(
      '(l.n IS NOT NULL)',
    );
  });
});
