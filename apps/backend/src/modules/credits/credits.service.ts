import { ConflictException, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { BookingErrorCode } from '../sessions/booking.errors.js';
import type { SessionWindow } from '../sessions/booking-time.js';
import type {
  CreditTransactionDto,
  CreditTransactionPageDto,
  CreditTransactionQueryDto,
} from './dto/credits.dto.js';
import { LAUNCHED } from './launch.js';
import { creditPrice } from './price.js';
import {
  splitHeld,
  type Payout,
  type TeacherShare,
} from './settlement-split.js';

type Tx = Prisma.TransactionClient;

/** Credits a student can spend, and credits held for booked sessions. */
export interface CreditBalance {
  available: number;
  held: number;
}

/** One credit row of a session, as the admin dispute detail page shows it. */
export interface SessionCreditRow {
  id: string;
  type: CreditTransactionDto['type'];
  userId: string;
  availableChange: number;
  heldChange: number;
  createdAt: Date;
}

interface CreditTransaction {
  userId: string;
  sessionId: string;
  type: 'RESERVATION' | 'RELEASE' | 'REFUND' | 'SETTLEMENT' | 'TRANSFER';
  /** Added to (+) or taken from (-) the student's credits. */
  available: number;
  held: number;
  /** Names the event. The database stores each event only once per student. */
  key: string;
}

/**
 * Learning credits: 1 credit = 1 hour (see docs/phase-11/DATABASE_DESIGN.md).
 * The ledger `credit_transactions` is the only record; a balance is the sum of
 * its rows. The database itself grants the 10 starting credits when an email is
 * verified, and refuses overdrafts, duplicates and amounts that don't match.
 *
 * Call these methods in the booking transaction, after lockParticipants().
 *
 * Raw SQL, because the ledger only exists after the Phase 11 launch. Until then
 * every session is free and nothing here touches it.
 */
@Injectable()
export class CreditsService {
  async balance(db: Tx, userId: string): Promise<CreditBalance> {
    const [balance] = await db.$queryRaw<CreditBalance[]>`
      SELECT COALESCE(SUM(available_change), 0)::float8 AS available,
             COALESCE(SUM(held_change), 0)::float8 AS held
        FROM credit_transactions WHERE user_id = ${userId}::uuid`;
    return balance;
  }

  async history(
    db: Tx,
    userId: string,
    { page, pageSize }: CreditTransactionQueryDto,
  ): Promise<CreditTransactionPageDto> {
    const [{ total }] = await db.$queryRaw<{ total: number }[]>`
      SELECT COUNT(*)::int AS total
        FROM credit_transactions WHERE user_id = ${userId}::uuid`;
    const items = await db.$queryRaw<CreditTransactionDto[]>`
      SELECT t.id, t.type::text AS type, t.created_at AS "createdAt",
             t.available_change::float8 AS "availableChange",
             t.held_change::float8 AS "heldChange",
             CASE WHEN s.id IS NOT NULL THEN
               json_build_object('id', s.id, 'skillName', k.name)
             END AS session
        FROM credit_transactions t
        LEFT JOIN learning_sessions s ON s.id = t.session_id
        LEFT JOIN skills k ON k.id = s.skill_id
       WHERE t.user_id = ${userId}::uuid
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    return {
      items,
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * Every credit row of one session, oldest first (both participants). Read-only;
   * for the admin dispute detail page. A session has only a handful of rows.
   */
  async sessionHistory(db: Tx, sessionId: string): Promise<SessionCreditRow[]> {
    return db.$queryRaw<SessionCreditRow[]>`
      SELECT id, type::text AS type, user_id AS "userId",
             available_change::float8 AS "availableChange",
             held_change::float8 AS "heldChange",
             created_at AS "createdAt"
        FROM credit_transactions
       WHERE session_id = ${sessionId}::uuid
       ORDER BY created_at, id`;
  }

  /**
   * What a session at this time costs. Free (0) before the launch, and when the
   * database marked its request as sent before it.
   */
  async sessionCost(
    tx: Tx,
    requestId: string,
    window: SessionWindow,
  ): Promise<number> {
    if (!LAUNCHED) return 0;
    const [request] = await tx.$queryRaw<{ paid: boolean }[]>`
      SELECT uses_credits AS paid FROM learning_requests
       WHERE id = ${requestId}::uuid`;
    return request.paid ? creditPrice(window) : 0;
  }

  /** Makes the learner's held credits for a session equal to its cost. */
  async hold(
    tx: Tx,
    session: { id: string; learnerId: string },
    cost: number,
    key: string,
  ): Promise<void> {
    if (cost === 0) return;
    const extra = cost - (await this.heldFor(tx, session.id));
    if (extra === 0) return;
    if (extra > (await this.balance(tx, session.learnerId)).available) {
      throw new ConflictException({
        message:
          "The learner doesn't have enough learning credits for this session.",
        code: BookingErrorCode.NOT_ENOUGH_CREDITS,
      });
    }
    await this.record(tx, {
      userId: session.learnerId,
      sessionId: session.id,
      type: extra > 0 ? 'RESERVATION' : 'RELEASE',
      available: -extra,
      held: extra,
      key,
    });
  }

  /**
   * What settle() would pay out for a session right now, without writing
   * anything: the credits held for it and their split for the teacher share.
   * settle() pays out exactly this, and the administrators' settlement
   * preview shows it, so the two can't work it out differently.
   * Nothing before the launch, and nothing for a free session.
   */
  async payout(
    tx: Tx,
    sessionId: string,
    teacherShare: TeacherShare,
  ): Promise<Payout & { held: number }> {
    if (!LAUNCHED) return { held: 0, toLearner: 0, toTeacher: 0 };
    const held = await this.heldFor(tx, sessionId); // 0 for a free session
    return { held, ...splitHeld(held, teacherShare) };
  }

  /**
   * Pays out the credits held for a session: the teacher's share to the teacher,
   * the rest back to the learner. Nothing is left to pay out a second time.
   * Returns what moved (nothing before the launch or for a free session).
   */
  async settle(
    tx: Tx,
    session: { id: string; learnerId: string; teacherId: string },
    teacherShare: TeacherShare,
    event: 'cancel' | 'complete' | 'resolve',
  ): Promise<Payout> {
    if (!LAUNCHED) return { toLearner: 0, toTeacher: 0 };
    const { toLearner: refund, toTeacher: earned } = await this.payout(
      tx,
      session.id,
      teacherShare,
    );
    const { id: sessionId, learnerId, teacherId } = session;
    const key = `${event}:${sessionId}`;
    if (refund > 0) {
      await this.record(tx, {
        userId: learnerId,
        sessionId,
        type: 'REFUND',
        available: refund,
        held: -refund,
        key: `${key}:refund`,
      });
    }
    if (earned > 0) {
      await this.record(tx, {
        userId: learnerId,
        sessionId,
        type: 'SETTLEMENT',
        available: 0,
        held: -earned,
        key: `${key}:settlement`,
      });
      await this.record(tx, {
        userId: teacherId,
        sessionId,
        type: 'TRANSFER',
        available: earned,
        held: 0,
        key: `${key}:transfer`,
      });
    }
    return { toLearner: refund, toTeacher: earned };
  }

  /** The credits currently held for a session. */
  private async heldFor(tx: Tx, sessionId: string): Promise<number> {
    const [{ held }] = await tx.$queryRaw<{ held: number }[]>`
      SELECT COALESCE(SUM(held_change), 0)::float8 AS held
        FROM credit_transactions WHERE session_id = ${sessionId}::uuid`;
    return held;
  }

  private async record(tx: Tx, entry: CreditTransaction): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO credit_transactions
        (id, user_id, session_id, type, available_change, held_change, idempotency_key)
      VALUES (uuidv7(), ${entry.userId}::uuid, ${entry.sessionId}::uuid,
              ${entry.type}::credit_transaction_type,
              ${entry.available}::float8, ${entry.held}::float8, ${entry.key})`;
  }
}
