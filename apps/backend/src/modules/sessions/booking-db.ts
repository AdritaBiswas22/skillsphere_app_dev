import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { BookingErrorCode } from './booking.errors.js';
import type { SessionWindow } from './booking-time.js';

type Tx = Prisma.TransactionClient;

/**
 * Takes the per-student scheduling locks for both participants (transaction
 * scoped, released at commit/rollback). Uses the SAME database function as
 * the overlap trigger, so lock keys can never differ between the two.
 */
export async function lockParticipants(
  tx: Tx,
  firstUserId: string,
  secondUserId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT learning_sessions_lock_participants(${firstUserId}::uuid, ${secondUserId}::uuid)`;
}

/**
 * The same locks, for both participants of a session. Take them before reading
 * or changing a session whose credits may change.
 */
export async function lockSession(tx: Tx, sessionId: string): Promise<void> {
  await tx.$executeRaw`
    SELECT learning_sessions_lock_participants(teacher_id, learner_id)
      FROM learning_sessions WHERE id = ${sessionId}::uuid`;
}

/**
 * Does either user have another SCHEDULED session overlapping [startsAt, endsAt)?
 * (Call after lockParticipants inside the same transaction to be race-free.)
 */
export async function hasOverlap(
  tx: Tx,
  userIds: string[],
  window: SessionWindow,
  excludeSessionId?: string,
): Promise<boolean> {
  const clash = await tx.learningSession.findFirst({
    where: {
      status: 'SCHEDULED',
      ...(excludeSessionId ? { id: { not: excludeSessionId } } : {}),
      OR: [{ teacherId: { in: userIds } }, { learnerId: { in: userIds } }],
      startsAt: { lt: window.endsAt },
      endsAt: { gt: window.startsAt },
    },
    select: { id: true },
  });
  return clash !== null;
}

export function sessionConflict(message?: string): ConflictException {
  return new ConflictException({
    message:
      message ??
      'This time overlaps another scheduled session for one of the participants.',
    code: BookingErrorCode.SESSION_CONFLICT,
  });
}

function databaseCode(error: unknown): string | undefined {
  const e = error as {
    code?: unknown;
    meta?: {
      code?: unknown;
      driverAdapterError?: { cause?: { originalCode?: unknown } };
    };
    cause?: { originalCode?: unknown; code?: unknown };
  };
  for (const candidate of [
    e?.meta?.driverAdapterError?.cause?.originalCode,
    e?.cause?.originalCode,
    e?.meta?.code,
    e?.cause?.code,
    e?.code,
  ]) {
    if (typeof candidate === 'string') return candidate;
  }
  return undefined;
}

/** The overlap trigger fired (SQLSTATE 23P01 exclusion_violation). */
export function isOverlapViolation(error: unknown): boolean {
  if (databaseCode(error) === '23P01') return true;
  const raw = (error as { message?: unknown })?.message;
  const message = typeof raw === 'string' ? raw : '';
  return (
    message.includes('learning_sessions_no_overlap') ||
    message.includes('overlaps this time')
  );
}

/** A unique constraint was violated (Prisma P2002 / SQLSTATE 23505). */
export function isUniqueViolation(error: unknown): boolean {
  const code = databaseCode(error);
  return code === 'P2002' || code === '23505';
}

/** A rule of the database refused the change (SQLSTATE 23514 check_violation). */
export function isCheckViolation(error: unknown): boolean {
  return databaseCode(error) === '23514';
}

/**
 * Trying again can't help: the data itself is refused (SQLSTATE classes 22, 23
 * and 42, or Prisma's own validation). Anything else, such as a lost
 * connection, may work later.
 */
export function isPermanentFailure(error: unknown): boolean {
  return (
    /^(22|23|42)/.test(databaseCode(error) ?? '') ||
    (error as Error)?.name === 'PrismaClientValidationError'
  );
}
