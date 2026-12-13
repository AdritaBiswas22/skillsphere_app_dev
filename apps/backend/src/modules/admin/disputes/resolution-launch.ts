import {
  type NotificationType,
  Prisma,
} from '../../../generated/prisma/client.js';
import type { TeacherShare } from '../../credits/settlement-split.js';
import type { DisputeOutcome } from './dto/disputes.dto.js';

/**
 * Dispute resolution is launched when the Phase 12 schema is part of the Prisma
 * client (docs/phase-12/DISPUTE_RESOLUTION_DESIGN.md). The Phase 12 SQL needs
 * the Phase 11 SQL first, so this also means credits are launched. Until then
 * the admin dispute endpoints are not registered at all.
 *
 * The code reads the Phase 11 and Phase 12 columns with raw SQL, so it compiles
 * with today's schema too.
 */
export const RESOLUTION_LAUNCHED =
  'disputeResolvedAt' in Prisma.LearningSessionScalarFieldEnum;

/** Adds Phase 12 columns that the current Prisma client may not know. */
export const ifResolutionLaunched = (
  columns: Record<string, unknown>,
): object => (RESOLUTION_LAUNCHED ? columns : {});

/**
 * Where the optional private note for administrators lives in a
 * DISPUTE_RESOLVED audit entry's `details` (decision E).
 */
export const AUDIT_PRIVATE_NOTE_KEY = 'privateNote';

/**
 * The teacher's share of the held credits for each decision (decision A);
 * the rest goes back to the learner. The database checks the same shares
 * (learning_sessions_credits_match).
 */
export const TEACHER_SHARE: Readonly<Record<DisputeOutcome, TeacherShare>> = {
  LEARNER_REFUNDED: 0,
  SPLIT: 0.5,
  TEACHER_PAID: 1,
};

/**
 * Whether a decision is allowed for a session (decision D): a free session
 * cannot be split, since nothing was paid. resolve() refuses such a decision
 * and the settlement preview leaves it out, from this one rule.
 */
export const outcomeAllowed = (
  outcome: DisputeOutcome,
  creditCost: number,
): boolean => !(outcome === 'SPLIT' && creditCost === 0);

/** The notification type that the database only knows after the Phase 12 launch. */
export const RESOLUTION_NOTIFICATION =
  'SESSION_DISPUTE_RESOLVED' as string as NotificationType;
