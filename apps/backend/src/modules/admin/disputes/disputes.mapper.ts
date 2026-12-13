import type {
  DisputeBalanceDto,
  DisputeCreditRowDto,
  DisputeDeciderDto,
  DisputeDetailDto,
  DisputeListItemDto,
  DisputeOutcome,
  DisputeParticipantDto,
  DisputeSettlementPreviewDto,
  ParticipantRole,
} from './dto/disputes.dto.js';
import type { SessionCreditRow } from '../../credits/credits.service.js';
import type { Payout } from '../../credits/settlement-split.js';
import { outcomeAllowed } from './resolution-launch.js';

/** What CreditsService.payout() returned for each decision. */
export type DisputePayouts = Readonly<
  Record<DisputeOutcome, Payout & { held: number }>
>;

/** One disputed session as the list query returns it. */
export interface DisputeRow {
  sessionId: string;
  status: string;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  creditCost: number;
  disputedAt: Date;
  disputedById: string;
  skillId: string;
  skillName: string;
  teacherId: string;
  teacherName: string | null;
  teacherUniversityName: string | null;
  teacherUniversityShortName: string | null;
  learnerId: string;
  learnerName: string | null;
  learnerUniversityName: string | null;
  learnerUniversityShortName: string | null;
  resolvedAt: Date | null;
  outcome: DisputeOutcome | null;
  resolvedById: string | null;
  resolvedByName: string | null;
}

/** The detail query adds the private fields shown only on the detail page. */
export interface DisputeDetailRow extends DisputeRow {
  reason: string | null;
  note: string | null;
  privateNote: string | null;
  teacherEmail: string;
  learnerEmail: string;
  bookedAt: Date;
  updatedAt: Date;
  learnerConfirmedAt: Date | null;
  teacherConfirmedAt: Date | null;
}

/** Same fallback as the participant cards in the app. */
const NO_NAME = 'Student';

const participant = (
  userId: string,
  name: string | null,
  universityName: string | null,
  universityShortName: string | null,
): DisputeParticipantDto => ({
  userId,
  displayName: name ?? NO_NAME,
  university: universityName
    ? { name: universityName, shortName: universityShortName }
    : null,
});

const decider = (row: DisputeRow): DisputeDeciderDto | null =>
  row.resolvedById
    ? { userId: row.resolvedById, displayName: row.resolvedByName }
    : null;

const reportedBy = (row: DisputeRow): ParticipantRole =>
  row.disputedById === row.teacherId ? 'TEACHER' : 'LEARNER';

/**
 * A list row. Built field by field, so the dispute reason, email addresses and
 * notes can never reach the list, whatever the row contains (decision J).
 */
export function toDisputeListItem(row: DisputeRow): DisputeListItemDto {
  return {
    sessionId: row.sessionId,
    skill: { id: row.skillId, name: row.skillName },
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    creditCost: row.creditCost,
    reportedBy: reportedBy(row),
    reportedAt: row.disputedAt,
    teacher: participant(
      row.teacherId,
      row.teacherName,
      row.teacherUniversityName,
      row.teacherUniversityShortName,
    ),
    learner: participant(
      row.learnerId,
      row.learnerName,
      row.learnerUniversityName,
      row.learnerUniversityShortName,
    ),
    state: row.resolvedAt ? 'RESOLVED' : 'OPEN',
    outcome: row.outcome,
    resolvedAt: row.resolvedAt,
    resolvedBy: decider(row),
  };
}

/**
 * The settlement preview (decision F): the server's own payout for each
 * decision, copied as it is, never worked out here. null when there is
 * nothing to decide (decided, or not SCHEDULED), when no payouts were read,
 * or when the held credits don't match: the payouts must all start from the
 * same held amount, equal to the ledger rows shown (heldNow) and to the
 * session's cost. The database refuses to settle an open dispute whose held
 * credits differ from its cost (learning_sessions_credits_match), so such
 * amounts would never be paid and are not shown.
 */
export function toSettlementPreview(
  row: Pick<DisputeRow, 'status' | 'resolvedAt' | 'creditCost'>,
  heldNow: number,
  payouts: DisputePayouts | null,
): DisputeSettlementPreviewDto | null {
  if (!payouts || row.resolvedAt || row.status !== 'SCHEDULED') return null;
  const { LEARNER_REFUNDED, SPLIT, TEACHER_PAID } = payouts;
  const held = LEARNER_REFUNDED.held;
  const consistent =
    held === heldNow &&
    held === row.creditCost &&
    SPLIT.held === held &&
    TEACHER_PAID.held === held;
  if (!consistent) return null;
  const amounts = ({ toLearner, toTeacher }: Payout) => ({
    toLearner,
    toTeacher,
  });
  return {
    held,
    LEARNER_REFUNDED: amounts(LEARNER_REFUNDED),
    SPLIT: outcomeAllowed('SPLIT', row.creditCost) ? amounts(SPLIT) : null,
    TEACHER_PAID: amounts(TEACHER_PAID),
  };
}

export function toDisputeDetail(
  row: DisputeDetailRow,
  credits: SessionCreditRow[],
  balances: { teacher: DisputeBalanceDto; learner: DisputeBalanceDto },
  payouts: DisputePayouts | null = null,
): DisputeDetailDto {
  const heldNow = credits.reduce((sum, t) => sum + t.heldChange, 0);
  const item = toDisputeListItem(row);
  const resolvedBy = decider(row);
  const creditRows: DisputeCreditRowDto[] = credits.map((t) => ({
    id: t.id,
    type: t.type,
    participant: t.userId === row.teacherId ? 'TEACHER' : 'LEARNER',
    availableChange: t.availableChange,
    heldChange: t.heldChange,
    createdAt: t.createdAt,
  }));
  return {
    sessionId: row.sessionId,
    status: row.status,
    skill: item.skill,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    timezone: row.timezone,
    creditCost: row.creditCost,
    heldNow,
    reportedBy: item.reportedBy,
    reportedAt: item.reportedAt,
    reason: row.reason,
    teacher: {
      userId: item.teacher.userId,
      displayName: item.teacher.displayName,
      university: item.teacher.university,
      email: row.teacherEmail,
      balance: balances.teacher,
    },
    learner: {
      userId: item.learner.userId,
      displayName: item.learner.displayName,
      university: item.learner.university,
      email: row.learnerEmail,
      balance: balances.learner,
    },
    timeline: {
      bookedAt: row.bookedAt,
      learnerConfirmedAt: row.learnerConfirmedAt,
      teacherConfirmedAt: row.teacherConfirmedAt,
      updatedAt: row.updatedAt,
    },
    credits: creditRows,
    state: item.state,
    resolution:
      row.resolvedAt && row.outcome && resolvedBy
        ? {
            outcome: row.outcome,
            resolvedAt: row.resolvedAt,
            resolvedBy,
            note: row.note ?? '',
            privateNote: row.privateNote,
          }
        : null,
    settlementPreview: toSettlementPreview(row, heldNow, payouts),
  };
}
