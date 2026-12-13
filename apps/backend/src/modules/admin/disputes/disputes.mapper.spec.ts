import type { SessionCreditRow } from '../../credits/credits.service.js';
import { splitHeld } from '../../credits/settlement-split.js';
import {
  type DisputeDetailRow,
  type DisputePayouts,
  toDisputeDetail,
  toDisputeListItem,
  toSettlementPreview,
} from './disputes.mapper.js';
import { TEACHER_SHARE } from './resolution-launch.js';

const T = '00000000-0000-7000-8000-000000000001';
const L = '00000000-0000-7000-8000-000000000002';
const ADMIN = '00000000-0000-7000-8000-000000000003';
const S = '00000000-0000-7000-8000-000000000004';
const at = (iso: string) => new Date(iso);

/** A full detail row: the list must still show none of its private fields. */
function row(overrides: Partial<DisputeDetailRow> = {}): DisputeDetailRow {
  return {
    sessionId: S,
    status: 'SCHEDULED',
    startsAt: at('2026-12-01T10:00:00Z'),
    endsAt: at('2026-12-01T11:00:00Z'),
    timezone: 'Asia/Dhaka',
    creditCost: 1,
    disputedAt: at('2026-12-01T11:30:00Z'),
    disputedById: L,
    skillId: 'skill-1',
    skillName: 'Python',
    teacherId: T,
    teacherName: 'Maya F.',
    teacherUniversityName: 'East University',
    teacherUniversityShortName: 'EU',
    learnerId: L,
    learnerName: null,
    learnerUniversityName: null,
    learnerUniversityShortName: null,
    resolvedAt: null,
    outcome: null,
    resolvedById: null,
    resolvedByName: null,
    reason: 'SECRET-REASON nobody came',
    note: null,
    privateNote: null,
    teacherEmail: 'maya@private.example',
    learnerEmail: 'learner@private.example',
    bookedAt: at('2026-11-20T09:00:00Z'),
    updatedAt: at('2026-12-01T11:30:00Z'),
    learnerConfirmedAt: null,
    teacherConfirmedAt: null,
    ...overrides,
  };
}

const credits: SessionCreditRow[] = [
  {
    id: 'c1',
    type: 'RESERVATION',
    userId: L,
    availableChange: -1,
    heldChange: 1,
    createdAt: at('2026-11-20T09:00:00Z'),
  },
];
const balances = {
  teacher: { available: 10, held: 0 },
  learner: { available: 9, held: 1 },
};

describe('toDisputeListItem', () => {
  it('never contains the reason, email addresses or notes', () => {
    const resolved = row({
      resolvedAt: at('2026-12-02T08:00:00Z'),
      outcome: 'SPLIT',
      resolvedById: ADMIN,
      resolvedByName: 'Admin A.',
      note: 'PUBLIC-NOTE',
      privateNote: 'PRIVATE-NOTE',
    });
    for (const item of [
      toDisputeListItem(row()),
      toDisputeListItem(resolved),
    ]) {
      const json = JSON.stringify(item);
      for (const hidden of [
        'SECRET-REASON',
        '@private.example',
        'PUBLIC-NOTE',
        'PRIVATE-NOTE',
        'email',
        'reason',
        'note',
      ]) {
        expect(json).not.toContain(hidden);
      }
    }
  });

  it('shows an open dispute with both participants and who reported it', () => {
    expect(toDisputeListItem(row())).toEqual({
      sessionId: S,
      skill: { id: 'skill-1', name: 'Python' },
      startsAt: at('2026-12-01T10:00:00Z'),
      endsAt: at('2026-12-01T11:00:00Z'),
      creditCost: 1,
      reportedBy: 'LEARNER',
      reportedAt: at('2026-12-01T11:30:00Z'),
      teacher: {
        userId: T,
        displayName: 'Maya F.',
        university: { name: 'East University', shortName: 'EU' },
      },
      // No profile or university: the app's fallbacks.
      learner: { userId: L, displayName: 'Student', university: null },
      state: 'OPEN',
      outcome: null,
      resolvedAt: null,
      resolvedBy: null,
    });
  });

  it('shows a resolved dispute with its outcome and decider', () => {
    const item = toDisputeListItem(
      row({
        disputedById: T,
        resolvedAt: at('2026-12-02T08:00:00Z'),
        outcome: 'TEACHER_PAID',
        resolvedById: ADMIN,
        resolvedByName: null,
      }),
    );
    expect(item).toMatchObject({
      reportedBy: 'TEACHER',
      state: 'RESOLVED',
      outcome: 'TEACHER_PAID',
      resolvedAt: at('2026-12-02T08:00:00Z'),
      resolvedBy: { userId: ADMIN, displayName: null },
    });
  });
});

describe('toDisputeDetail', () => {
  it('adds the reason, email addresses, balances, credits and timeline', () => {
    const detail = toDisputeDetail(row(), credits, balances);
    expect(detail).toMatchObject({
      status: 'SCHEDULED',
      timezone: 'Asia/Dhaka',
      reason: 'SECRET-REASON nobody came',
      heldNow: 1,
      teacher: { email: 'maya@private.example', balance: balances.teacher },
      learner: { email: 'learner@private.example', balance: balances.learner },
      timeline: { bookedAt: at('2026-11-20T09:00:00Z') },
      credits: [
        {
          id: 'c1',
          type: 'RESERVATION',
          participant: 'LEARNER',
          availableChange: -1,
          heldChange: 1,
        },
      ],
      state: 'OPEN',
      resolution: null,
    });
  });

  it('shows the decision, with the private note only here', () => {
    const settled: SessionCreditRow[] = [
      ...credits,
      {
        ...credits[0],
        id: 'c2',
        type: 'REFUND',
        availableChange: 0.5,
        heldChange: -0.5,
      },
      {
        ...credits[0],
        id: 'c3',
        type: 'SETTLEMENT',
        availableChange: 0,
        heldChange: -0.5,
      },
      {
        ...credits[0],
        id: 'c4',
        type: 'TRANSFER',
        userId: T,
        availableChange: 0.5,
        heldChange: 0,
      },
    ];
    const detail = toDisputeDetail(
      row({
        status: 'COMPLETED',
        resolvedAt: at('2026-12-02T08:00:00Z'),
        outcome: 'SPLIT',
        resolvedById: ADMIN,
        resolvedByName: 'Admin A.',
        note: 'Both were late.',
        privateNote: 'Checked the chat.',
      }),
      settled,
      balances,
    );
    expect(detail.heldNow).toBe(0);
    expect(detail.credits.map((c) => c.participant)).toEqual([
      'LEARNER',
      'LEARNER',
      'LEARNER',
      'TEACHER',
    ]);
    expect(detail.resolution).toEqual({
      outcome: 'SPLIT',
      resolvedAt: at('2026-12-02T08:00:00Z'),
      resolvedBy: { userId: ADMIN, displayName: 'Admin A.' },
      note: 'Both were late.',
      privateNote: 'Checked the chat.',
    });
  });
});

/** What CreditsService.payout() returns for each decision, for a held amount. */
const payoutsFor = (held: number): DisputePayouts => ({
  LEARNER_REFUNDED: {
    held,
    ...splitHeld(held, TEACHER_SHARE.LEARNER_REFUNDED),
  },
  SPLIT: { held, ...splitHeld(held, TEACHER_SHARE.SPLIT) },
  TEACHER_PAID: { held, ...splitHeld(held, TEACHER_SHARE.TEACHER_PAID) },
});

const heldRows = (held: number): SessionCreditRow[] =>
  held === 0
    ? []
    : [{ ...credits[0], availableChange: -held, heldChange: held }];

describe('settlementPreview', () => {
  it('an open paid dispute: the server payout for each decision, as it is', () => {
    const detail = toDisputeDetail(row(), credits, balances, payoutsFor(1));
    expect(detail.settlementPreview).toEqual({
      held: 1,
      LEARNER_REFUNDED: { toLearner: 1, toTeacher: 0 },
      SPLIT: { toLearner: 0.5, toTeacher: 0.5 },
      TEACHER_PAID: { toLearner: 0, toTeacher: 1 },
    });
    expect(detail.settlementPreview?.held).toBe(detail.heldNow);
  });

  it.each([
    [3, { toLearner: 1.5, toTeacher: 1.5 }],
    [0.25, { toLearner: 0.125, toTeacher: 0.125 }],
    [0.75, { toLearner: 0.375, toTeacher: 0.375 }],
    [4, { toLearner: 2, toTeacher: 2 }],
  ])('held %s: exact amounts, nothing rounded', (held, split) => {
    const preview = toDisputeDetail(
      row({ creditCost: held }),
      heldRows(held),
      balances,
      payoutsFor(held),
    ).settlementPreview;
    expect(preview).toEqual({
      held,
      LEARNER_REFUNDED: { toLearner: held, toTeacher: 0 },
      SPLIT: split,
      TEACHER_PAID: { toLearner: 0, toTeacher: held },
    });
  });

  it('a free session: nothing moves, and half/half is not offered', () => {
    const preview = toDisputeDetail(
      row({ creditCost: 0 }),
      [],
      balances,
      payoutsFor(0),
    ).settlementPreview;
    expect(preview).toEqual({
      held: 0,
      LEARNER_REFUNDED: { toLearner: 0, toTeacher: 0 },
      SPLIT: null,
      TEACHER_PAID: { toLearner: 0, toTeacher: 0 },
    });
  });

  it('a decided dispute, or one no longer scheduled: no preview', () => {
    const decided = row({
      status: 'COMPLETED',
      resolvedAt: at('2026-12-02T08:00:00Z'),
      outcome: 'TEACHER_PAID',
      resolvedById: ADMIN,
    });
    expect(toSettlementPreview(decided, 0, payoutsFor(0))).toBeNull();
    expect(
      toSettlementPreview(row({ status: 'CANCELLED' }), 1, payoutsFor(1)),
    ).toBeNull();
    // No payouts were read (the service reads none for a decided dispute).
    expect(
      toDisputeDetail(row(), credits, balances).settlementPreview,
    ).toBeNull();
  });

  it('held credits that do not match: no preview rather than wrong amounts', () => {
    // Paid session holding nothing (zero held, cost 1).
    expect(toSettlementPreview(row(), 0, payoutsFor(0))).toBeNull();
    // Holding less or more than the cost.
    expect(toSettlementPreview(row(), 0.5, payoutsFor(0.5))).toBeNull();
    expect(toSettlementPreview(row(), 2, payoutsFor(2))).toBeNull();
    // Ledger rows shown and the payouts disagree.
    expect(toSettlementPreview(row(), 0.75, payoutsFor(1))).toBeNull();
    // The payouts disagree with each other.
    const mixed = { ...payoutsFor(1), SPLIT: payoutsFor(0.5).SPLIT };
    expect(toSettlementPreview(row(), 1, mixed)).toBeNull();
  });

  it('copies only the two amounts, never other fields of the payout', () => {
    const extra = payoutsFor(1) as unknown as Record<string, object>;
    const withExtra = Object.fromEntries(
      Object.entries(extra).map(([k, v]) => [k, { ...v, secret: 'x' }]),
    ) as unknown as DisputePayouts;
    const preview = toSettlementPreview(row(), 1, withExtra);
    expect(JSON.stringify(preview)).not.toContain('secret');
  });
});
