import { RESOLUTION_LAUNCHED } from '../src/modules/admin/disputes/resolution-launch.js';
import { LAUNCHED } from '../src/modules/credits/launch.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import {
  prepareTestDatabase,
  TEST_DATABASE_NAME,
  testDatabaseClient,
} from './support/test-database.js';

/**
 * Whole-database integrity checks (Phase 12.4E). READ-ONLY: it writes nothing.
 *
 * The other suites check each action as it happens. This one looks at
 * everything they (and earlier runs) left in the isolated test database and
 * checks the money and privacy rules that must hold for every row at once:
 * the credit ledger, dispute decisions, their audit entries and the
 * notifications. Run it after the other suites to cover their data.
 *
 * Each query returns the rows that break a rule, so a failure names them.
 */

type Row = Record<string, unknown>;

describe('Ledger, decision and privacy integrity (e2e, test database, read-only)', () => {
  let db: PrismaClient;

  /**
   * Rows breaking a rule. The SQL is fixed text (no input), and it runs in a
   * READ ONLY transaction, so PostgreSQL itself refuses any write.
   */
  const offenders = (sql: string): Promise<Row[]> =>
    db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      return tx.$queryRawUnsafe<Row[]>(sql);
    });

  beforeAll(async () => {
    const { testUrl } = await prepareTestDatabase();
    db = testDatabaseClient(testUrl);
    const [{ name }] = await db.$queryRaw<{ name: string }[]>`
      SELECT current_database() AS name`;
    // Never anything but the isolated test database.
    expect(name).toBe(TEST_DATABASE_NAME);
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('cannot write', async () => {
    await expect(
      offenders('CREATE TEMPORARY TABLE e2e_integrity_probe (x int)'),
    ).rejects.toThrow(/read-only/i);
  });

  describe.runIf(LAUNCHED)('credit ledger (Phase 11)', () => {
    it('no student has a negative available or held balance', async () => {
      expect(
        await offenders(`
          SELECT user_id::text, SUM(available_change)::text AS available,
                 SUM(held_change)::text AS held
            FROM credit_transactions
           GROUP BY user_id
          HAVING SUM(available_change) < 0 OR SUM(held_change) < 0`),
      ).toEqual([]);
    });

    it('credits are only moved, never created or lost, by a session', async () => {
      // Reservation, release, refund, settlement + transfer each add up to zero.
      expect(
        await offenders(`
          SELECT session_id::text, SUM(available_change + held_change)::text AS total
            FROM credit_transactions
           WHERE session_id IS NOT NULL
           GROUP BY session_id
          HAVING SUM(available_change + held_change) <> 0`),
      ).toEqual([]);
    });

    it('a session holds exactly its cost while scheduled and nothing afterwards', async () => {
      expect(
        await offenders(`
          SELECT s.id::text, s.status::text, s.credit_cost::text,
                 SUM(t.held_change)::text AS held
            FROM learning_sessions s
            JOIN credit_transactions t ON t.session_id = s.id
           GROUP BY s.id
          HAVING SUM(t.held_change) <>
                 CASE WHEN s.status = 'SCHEDULED' THEN s.credit_cost ELSE 0 END`),
      ).toEqual([]);
    });

    it('every session is paid out at most once, and the teacher gets what the learner paid', async () => {
      expect(
        await offenders(`
          SELECT session_id::text, type::text, COUNT(*)::int AS rows
            FROM credit_transactions
           WHERE type IN ('REFUND', 'SETTLEMENT', 'TRANSFER')
           GROUP BY session_id, type
          HAVING COUNT(*) > 1`),
      ).toEqual([]);
      expect(
        await offenders(`
          SELECT session_id::text
            FROM credit_transactions
           WHERE session_id IS NOT NULL
           GROUP BY session_id
          HAVING COALESCE(SUM(held_change) FILTER (WHERE type = 'SETTLEMENT'), 0)
               + COALESCE(SUM(available_change) FILTER (WHERE type = 'TRANSFER'), 0) <> 0`),
      ).toEqual([]);
    });

    it('no transaction is recorded twice', async () => {
      expect(
        await offenders(`
          SELECT user_id::text, idempotency_key
            FROM credit_transactions
           GROUP BY user_id, idempotency_key
          HAVING COUNT(*) > 1`),
      ).toEqual([]);
    });

    it('free sessions have no credit rows', async () => {
      expect(
        await offenders(`
          SELECT DISTINCT s.id::text
            FROM learning_sessions s
            JOIN credit_transactions t ON t.session_id = s.id
           WHERE s.credit_cost = 0`),
      ).toEqual([]);
    });

    it('reviews exist only for completed sessions', async () => {
      expect(
        await offenders(`
          SELECT r.id::text, s.status::text
            FROM reviews r
            JOIN learning_sessions s ON s.id = r.session_id
           WHERE s.status <> 'COMPLETED'`),
      ).toEqual([]);
    });

    it('an undecided dispute keeps its session scheduled', async () => {
      const undecided = RESOLUTION_LAUNCHED
        ? 'AND dispute_resolved_at IS NULL'
        : '';
      expect(
        await offenders(`
          SELECT id::text, status::text
            FROM learning_sessions
           WHERE disputed_at IS NOT NULL ${undecided}
             AND status <> 'SCHEDULED'`),
      ).toEqual([]);
    });

    it('no notification contains a dispute reason', async () => {
      expect(
        await offenders(`
          SELECT n.id::text, n.type::text
            FROM notifications n
            JOIN learning_sessions s ON s.id = n.entity_id
           WHERE length(s.dispute_reason) >= 8
             AND (strpos(n.body, s.dispute_reason) > 0
                  OR strpos(n.title, s.dispute_reason) > 0)`),
      ).toEqual([]);
    });
  });

  describe.runIf(RESOLUTION_LAUNCHED)('dispute decisions (Phase 12)', () => {
    it('every decision has exactly one audit entry, and no audit entry lacks a decision', async () => {
      expect(
        await offenders(`
          SELECT s.id::text, COUNT(a.id)::int AS entries
            FROM learning_sessions s
            LEFT JOIN admin_audit_log a
                   ON a.target_id = s.id AND a.action = 'DISPUTE_RESOLVED'
           WHERE s.dispute_resolved_at IS NOT NULL
           GROUP BY s.id
          HAVING COUNT(a.id) <> 1`),
      ).toEqual([]);
      expect(
        await offenders(`
          SELECT a.id::text
            FROM admin_audit_log a
            LEFT JOIN learning_sessions s ON s.id = a.target_id
           WHERE a.action = 'DISPUTE_RESOLVED'
             AND (s.id IS NULL OR s.dispute_resolved_at IS NULL)`),
      ).toEqual([]);
    });

    it('the audit entry names the deciding admin, the outcome and the public note', async () => {
      expect(
        await offenders(`
          SELECT s.id::text
            FROM learning_sessions s
            JOIN admin_audit_log a
              ON a.target_id = s.id AND a.action = 'DISPUTE_RESOLVED'
           WHERE a.admin_id IS DISTINCT FROM s.dispute_resolved_by_id
              OR a.details->>'outcome' IS DISTINCT FROM s.dispute_outcome::text
              OR a.details->>'note' IS DISTINCT FROM s.dispute_resolution_note`),
      ).toEqual([]);
    });

    it('the outcome sets the session status (decision B)', async () => {
      expect(
        await offenders(`
          SELECT id::text, dispute_outcome::text, status::text
            FROM learning_sessions
           WHERE dispute_resolved_at IS NOT NULL
             AND status::text <> CASE dispute_outcome
                   WHEN 'LEARNER_REFUNDED' THEN 'CANCELLED' ELSE 'COMPLETED' END`),
      ).toEqual([]);
    });

    it('the ledger pays out exactly the approved share, as the audit entry says', async () => {
      expect(
        await offenders(`
          WITH paid AS (
            SELECT s.id, s.credit_cost, s.dispute_outcome,
                   COALESCE(SUM(t.available_change) FILTER (
                     WHERE t.type = 'REFUND' AND t.idempotency_key LIKE 'resolve:%'), 0) AS to_learner,
                   COALESCE(SUM(t.available_change) FILTER (
                     WHERE t.type = 'TRANSFER' AND t.idempotency_key LIKE 'resolve:%'), 0) AS to_teacher
              FROM learning_sessions s
              LEFT JOIN credit_transactions t ON t.session_id = s.id
             WHERE s.dispute_resolved_at IS NOT NULL
             GROUP BY s.id
          )
          SELECT p.id::text, p.dispute_outcome::text, p.credit_cost::text,
                 p.to_learner::text, p.to_teacher::text,
                 a.details->>'toLearner' AS audit_learner,
                 a.details->>'toTeacher' AS audit_teacher
            FROM paid p
            JOIN admin_audit_log a
              ON a.target_id = p.id AND a.action = 'DISPUTE_RESOLVED'
           WHERE p.to_teacher <> p.credit_cost * CASE p.dispute_outcome
                   WHEN 'LEARNER_REFUNDED' THEN 0 WHEN 'SPLIT' THEN 0.5 ELSE 1 END
              OR p.to_learner + p.to_teacher <> p.credit_cost
              OR (a.details->>'toLearner')::numeric <> p.to_learner
              OR (a.details->>'toTeacher')::numeric <> p.to_teacher`),
      ).toEqual([]);
    });

    it('no undecided session has a decision payout', async () => {
      expect(
        await offenders(`
          SELECT t.id::text, t.session_id::text
            FROM credit_transactions t
            JOIN learning_sessions s ON s.id = t.session_id
           WHERE t.idempotency_key LIKE 'resolve:%'
             AND s.dispute_resolved_at IS NULL`),
      ).toEqual([]);
    });

    it('decision notifications go only to the two participants, at most once each', async () => {
      expect(
        await offenders(`
          SELECT n.id::text
            FROM notifications n
            LEFT JOIN learning_sessions s ON s.id = n.entity_id
           WHERE n.type::text = 'SESSION_DISPUTE_RESOLVED'
             AND (s.id IS NULL OR s.dispute_resolved_at IS NULL
                  OR n.user_id NOT IN (s.teacher_id, s.learner_id))`),
      ).toEqual([]);
      expect(
        await offenders(`
          SELECT user_id::text, entity_id::text, COUNT(*)::int AS copies
            FROM notifications
           WHERE type::text = 'SESSION_DISPUTE_RESOLVED'
           GROUP BY user_id, entity_id
          HAVING COUNT(*) > 1`),
      ).toEqual([]);
    });

    it('admin dispute notifications go only to admins outside the session, at most once each', async () => {
      expect(
        await offenders(`
          SELECT n.id::text
            FROM notifications n
            JOIN users u ON u.id = n.user_id
            JOIN learning_sessions s ON s.id = n.entity_id
           WHERE n.dedupe_key LIKE 'admin-dispute:%'
             AND (u.role <> 'ADMIN' OR n.user_id IN (s.teacher_id, s.learner_id)
                  OR n.type::text <> 'SESSION_DISPUTE')`),
      ).toEqual([]);
      expect(
        await offenders(`
          SELECT user_id::text, entity_id::text
            FROM notifications
           WHERE dedupe_key LIKE 'admin-dispute:%'
           GROUP BY user_id, entity_id
          HAVING COUNT(*) > 1`),
      ).toEqual([]);
    });

    it('no notification contains a private note or the deciding admin’s name', async () => {
      expect(
        await offenders(`
          SELECT n.id::text
            FROM notifications n
            JOIN admin_audit_log a ON a.action = 'DISPUTE_RESOLVED'
           WHERE length(a.details->>'privateNote') >= 8
             AND (strpos(n.body, a.details->>'privateNote') > 0
                  OR strpos(n.title, a.details->>'privateNote') > 0)`),
      ).toEqual([]);
      expect(
        await offenders(`
          SELECT n.id::text
            FROM notifications n
            JOIN learning_sessions s ON s.id = n.entity_id
            JOIN profiles p ON p.user_id = s.dispute_resolved_by_id
           WHERE n.type::text = 'SESSION_DISPUTE_RESOLVED'
             AND length(p.display_name) >= 4
             AND (strpos(n.body, p.display_name) > 0
                  OR strpos(n.body, p.full_name) > 0)`),
      ).toEqual([]);
    });

    it('audit entries never contain an email address', async () => {
      expect(
        await offenders(`
          SELECT a.id::text
            FROM admin_audit_log a
            JOIN users u ON strpos(lower(a.details::text), lower(u.email)) > 0`),
      ).toEqual([]);
    });
  });

  it('no notification contains an email address', async () => {
    // Notifications show display names. The API refuses "@" in names, but
    // credits.e2e-spec.ts writes its students straight into the database with
    // the email as their name; such a name is not a leaked email address.
    expect(
      await offenders(`
        SELECT n.id::text
          FROM notifications n
          JOIN users u
            ON strpos(lower(n.body), lower(u.email)) > 0
            OR strpos(lower(n.title), lower(u.email)) > 0
         WHERE NOT EXISTS (
                 SELECT 1 FROM profiles p
                  WHERE p.user_id = u.id
                    AND lower(u.email) IN (lower(p.display_name), lower(p.full_name)))`),
    ).toEqual([]);
  });
});
