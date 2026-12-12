import {
  type NotificationType,
  Prisma,
} from '../../generated/prisma/client.js';

/**
 * Phase 11 is launched when its schema is part of the Prisma client (see
 * docs/phase-11/DATABASE_DESIGN.md). Until then, sessions are free and work as
 * before. After the launch this file can go: Prisma then knows these columns.
 */
export const LAUNCHED = 'creditCost' in Prisma.LearningSessionScalarFieldEnum;

/** Notification types that the database only knows after the launch. */
export const LAUNCHED_NOTIFICATIONS = {
  completion: 'SESSION_COMPLETION' as string as NotificationType,
  dispute: 'SESSION_DISPUTE' as string as NotificationType,
};

/** The new session data that the API reads. */
export interface SessionOutcome {
  creditCost: Prisma.Decimal;
  learnerConfirmedAt: Date | null;
  teacherConfirmedAt: Date | null;
  disputedAt: Date | null;
  disputedById: string | null;
  disputeReason: string | null;
  reviews: { reviewerId: string }[];
}

/** Adds columns that the current Prisma client may not know (no types yet). */
export const ifLaunched = (columns: Record<string, unknown>): object =>
  LAUNCHED ? columns : {};
