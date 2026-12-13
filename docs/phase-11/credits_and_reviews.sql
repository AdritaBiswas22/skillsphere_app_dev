-- PROPOSAL, NOT APPLIED: Phase 11, learning credits and reviews.
-- Kept outside prisma/migrations until it is approved. See DATABASE_DESIGN.md.
--
-- Applying this file IS the Phase 11 launch: requests that exist at that moment
-- stay free, every later request uses credits. Apply it together with the new
-- booking code, while the backend is stopped.
--
-- Additive: no table, column or row is removed.

-- CreateEnum
CREATE TYPE "credit_transaction_type" AS ENUM ('INITIAL_GRANT', 'RESERVATION', 'RELEASE', 'REFUND', 'SETTLEMENT', 'TRANSFER');

-- AlterEnum: new notifications.
ALTER TYPE "notification_type" ADD VALUE 'SESSION_COMPLETION';
ALTER TYPE "notification_type" ADD VALUE 'SESSION_DISPUTE';

-- AlterTable: the launch boundary. Existing requests become false, new ones true.
ALTER TABLE "learning_requests" ADD COLUMN "uses_credits" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "learning_requests" ALTER COLUMN "uses_credits" SET DEFAULT true;

-- AlterTable
ALTER TABLE "learning_sessions"
    ADD COLUMN "credit_cost" DECIMAL(10,3) NOT NULL DEFAULT 0,
    ADD COLUMN "learner_confirmed_at" TIMESTAMPTZ(3),
    ADD COLUMN "teacher_confirmed_at" TIMESTAMPTZ(3),
    ADD COLUMN "disputed_at" TIMESTAMPTZ(3),
    ADD COLUMN "disputed_by_id" UUID,
    ADD COLUMN "dispute_reason" VARCHAR(500);

-- CreateTable
CREATE TABLE "credit_transactions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "session_id" UUID,
    "type" "credit_transaction_type" NOT NULL,
    "available_change" DECIMAL(10,3) NOT NULL,
    "held_change" DECIMAL(10,3) NOT NULL,
    "idempotency_key" VARCHAR(150) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "reviewee_id" UUID NOT NULL,
    "rating" SMALLINT NOT NULL,
    "comment" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_transactions_user_id_created_at_idx" ON "credit_transactions"("user_id", "created_at");
CREATE INDEX "credit_transactions_session_id_idx" ON "credit_transactions"("session_id");
CREATE UNIQUE INDEX "credit_transactions_user_id_idempotency_key_key" ON "credit_transactions"("user_id", "idempotency_key");
CREATE INDEX "reviews_reviewee_id_created_at_idx" ON "reviews"("reviewee_id", "created_at");
CREATE UNIQUE INDEX "reviews_session_id_reviewer_id_key" ON "reviews"("session_id", "reviewer_id");

-- AddForeignKey
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_disputed_by_id_fkey" FOREIGN KEY ("disputed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_transactions" ADD CONSTRAINT "credit_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "credit_transactions" ADD CONSTRAINT "credit_transactions_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "learning_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "learning_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_reviewee_id_fkey" FOREIGN KEY ("reviewee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Launch boundary
-- =============================================================================

-- A new request always uses credits, and the mark never changes.
CREATE FUNCTION "learning_requests_launch_boundary"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."uses_credits" <> COALESCE(OLD."uses_credits", true) THEN
        RAISE EXCEPTION 'Only requests from before the Phase 11 launch are free'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_requests_launch_boundary';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "learning_requests_launch_boundary"
    BEFORE INSERT OR UPDATE OF "uses_credits" ON "learning_requests"
    FOR EACH ROW
    EXECUTE FUNCTION "learning_requests_launch_boundary"();

-- A session costs credits exactly when its request does, also after rescheduling.
CREATE FUNCTION "learning_sessions_cost_matches_request"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF (NEW."credit_cost" > 0) <> (
        SELECT r."uses_credits" FROM "learning_requests" r WHERE r."id" = NEW."request_id"
    ) THEN
        RAISE EXCEPTION 'A session costs credits exactly when its request does'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_sessions_cost_matches_request';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "learning_sessions_cost_matches_request"
    BEFORE INSERT OR UPDATE OF "credit_cost", "request_id" ON "learning_sessions"
    FOR EACH ROW
    EXECUTE FUNCTION "learning_sessions_cost_matches_request"();

-- =============================================================================
-- Sessions (hand-written CHECKs; Prisma ignores them, so they cause no drift)
-- =============================================================================

-- 1 credit = 1 hour. 0 = free (requested before the launch).
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_credit_cost_matches_duration"
    CHECK ("credit_cost" = 0 OR "credit_cost" * 3600 = EXTRACT(EPOCH FROM "ends_at" - "starts_at"));

-- Replaces the old rule, which required a person who completed the session.
-- No completed_by_id = completed automatically.
ALTER TABLE "learning_sessions" DROP CONSTRAINT "learning_sessions_completion_consistent";
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_completion_consistent"
    CHECK (
        ("completed_at" IS NOT NULL) = ("status" = 'COMPLETED')
        AND ("completed_by_id" IS NULL
             OR ("status" = 'COMPLETED' AND "completed_by_id" IN ("teacher_id", "learner_id")))
    );

-- Completed = both confirmed, or 24 hours after the planned end. Only a free
-- session may still be completed by one participant (how it worked before).
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_completion_allowed"
    CHECK (
        "status" <> 'COMPLETED'
        OR num_nonnulls("learner_confirmed_at", "teacher_confirmed_at") = 2
        OR "completed_at" - "ends_at" >= INTERVAL '24 hours'
        OR ("credit_cost" = 0 AND "completed_by_id" IS NOT NULL)
    );

ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_confirmed_after_end"
    CHECK ("learner_confirmed_at" >= "ends_at" AND "teacher_confirmed_at" >= "ends_at");

-- A session that costs credits can't be cancelled once it has started.
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_cancelled_before_start"
    CHECK ("status" <> 'CANCELLED' OR "credit_cost" = 0 OR "cancelled_at" < "starts_at");

-- A dispute is made by a participant after the start. It keeps the session
-- SCHEDULED, so nothing is paid out (an admin decides: Phase 12).
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_dispute_consistent"
    CHECK (
        num_nonnulls("disputed_at", "disputed_by_id") IN (0, 2)
        AND ("disputed_by_id" IS NULL OR "disputed_by_id" IN ("teacher_id", "learner_id"))
        AND ("dispute_reason" IS NULL OR "disputed_at" IS NOT NULL)
        AND ("disputed_at" IS NULL OR ("status" = 'SCHEDULED' AND "disputed_at" >= "starts_at"))
    );

-- A dispute can't be removed or replaced (Phase 12 lets an admin resolve it).
CREATE FUNCTION "learning_sessions_dispute_is_final"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Only an administrator can resolve a dispute'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_sessions_dispute_is_final';
END;
$$;

CREATE TRIGGER "learning_sessions_dispute_is_final"
    BEFORE UPDATE ON "learning_sessions"
    FOR EACH ROW
    WHEN (OLD."disputed_at" IS NOT NULL
          AND (OLD."disputed_at", OLD."disputed_by_id", OLD."dispute_reason")
              IS DISTINCT FROM (NEW."disputed_at", NEW."disputed_by_id", NEW."dispute_reason"))
    EXECUTE FUNCTION "learning_sessions_dispute_is_final"();

-- =============================================================================
-- Credit history. Balance = the sum of its rows:
--   available = SUM(available_change), held = SUM(held_change)
-- =============================================================================

ALTER TABLE "credit_transactions" ADD CONSTRAINT "credit_transactions_type_consistent"
    CHECK (
        ("session_id" IS NULL) = ("type" = 'INITIAL_GRANT')
        AND CASE "type"
            WHEN 'INITIAL_GRANT' THEN "available_change" = 10 AND "held_change" = 0 AND "idempotency_key" = 'initial-grant'
            WHEN 'RESERVATION' THEN "held_change" > 0 AND "available_change" = -"held_change"
            WHEN 'RELEASE' THEN "held_change" < 0 AND "available_change" = -"held_change"
            WHEN 'REFUND' THEN "held_change" < 0 AND "available_change" = -"held_change"
            WHEN 'SETTLEMENT' THEN "held_change" < 0 AND "available_change" = 0
            WHEN 'TRANSFER' THEN "held_change" = 0 AND "available_change" > 0
        END
    );

-- Nobody can spend more than they have. The row waits for the same per-student
-- locks as booking, so two transactions can't spend the same credits.
CREATE FUNCTION "credit_transactions_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    -- Other levels would read the balance from before the lock.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Credits can only change in a READ COMMITTED transaction';
    END IF;

    PERFORM "learning_sessions_lock_participants"(s."teacher_id", s."learner_id")
       FROM "learning_sessions" s WHERE s."id" = NEW."session_id";
    PERFORM "learning_sessions_lock_participants"(NEW."user_id", NEW."user_id");

    IF NEW."available_change" < 0 AND NEW."available_change" + (
        SELECT COALESCE(SUM(t."available_change"), 0)
          FROM "credit_transactions" t WHERE t."user_id" = NEW."user_id"
    ) < 0 THEN
        RAISE EXCEPTION 'Not enough learning credits'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'credit_transactions_no_overdraft';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "credit_transactions_guard"
    BEFORE INSERT ON "credit_transactions"
    FOR EACH ROW
    EXECUTE FUNCTION "credit_transactions_guard"();

-- The history is permanent. Only the starting credits of an account that never
-- had a paid session disappear, together with that account.
CREATE FUNCTION "credit_transactions_append_only"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD."session_id" IS NULL
           AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = OLD."user_id") THEN
            RETURN OLD;
        END IF;
    END IF;
    RAISE EXCEPTION 'Credit transactions are append-only: % is not allowed', TG_OP
        USING ERRCODE = 'check_violation', CONSTRAINT = 'credit_transactions_append_only';
END;
$$;

CREATE TRIGGER "credit_transactions_append_only"
    BEFORE UPDATE OR DELETE ON "credit_transactions"
    FOR EACH ROW
    EXECUTE FUNCTION "credit_transactions_append_only"();

CREATE TRIGGER "credit_transactions_no_truncate"
    BEFORE TRUNCATE ON "credit_transactions"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "credit_transactions_append_only"();

-- At COMMIT, the credits of a session must match its state exactly:
--   SCHEDULED (also disputed)             the learner's credits are held
--   COMPLETED                             the teacher has all of them
--   CANCELLED by the learner, last 24 h   half each
--   CANCELLED otherwise                   the learner has all of them back
-- The 24 hours count from the currently agreed start. Free sessions have no rows.
-- So a charge, refund or payout can't be missing, doubled or wrong.
CREATE FUNCTION "learning_sessions_credits_match"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    target UUID;
    s "learning_sessions"%ROWTYPE;
    held NUMERIC := 0;
    earned NUMERIC := 0;
    matches BOOLEAN;
BEGIN
    IF TG_TABLE_NAME = 'learning_sessions' THEN
        target := NEW."id";
    ELSE
        target := NEW."session_id";
    END IF;
    SELECT * INTO s FROM "learning_sessions" WHERE "id" = target;
    IF NOT FOUND THEN
        RETURN NULL; -- Deleted again in the same transaction.
    END IF;

    IF s."status" = 'SCHEDULED' THEN
        held := s."credit_cost";
    ELSIF s."status" = 'COMPLETED' THEN
        earned := s."credit_cost";
    ELSIF s."cancelled_by_id" = s."learner_id"
          AND s."starts_at" - s."cancelled_at" <= INTERVAL '24 hours' THEN
        earned := s."credit_cost" / 2;
    END IF;

    SELECT COALESCE(SUM(t."held_change") FILTER (WHERE t."user_id" = s."learner_id"), 0) = held
       AND COALESCE(SUM(t."available_change") FILTER (WHERE t."user_id" = s."learner_id"), 0) = -(held + earned)
       AND COALESCE(SUM(t."available_change") FILTER (WHERE t."user_id" = s."teacher_id"), 0) = earned
       AND COUNT(*) FILTER (WHERE t."user_id" NOT IN (s."learner_id", s."teacher_id")) = 0
       AND COUNT(*) FILTER (WHERE t."user_id" = s."teacher_id" AND t."type" <> 'TRANSFER') = 0
       AND (s."credit_cost" > 0 OR COUNT(*) = 0)
      INTO matches
      FROM "credit_transactions" t WHERE t."session_id" = target;

    IF NOT matches THEN
        RAISE EXCEPTION 'The credits of session % do not match its state (%)', target, s."status"
            USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_sessions_credits_match';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "learning_sessions_credits_match"
    AFTER INSERT OR UPDATE ON "learning_sessions"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW."credit_cost" > 0)
    EXECUTE FUNCTION "learning_sessions_credits_match"();

CREATE CONSTRAINT TRIGGER "credit_transactions_match_session"
    AFTER INSERT ON "credit_transactions"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW."session_id" IS NOT NULL)
    EXECUTE FUNCTION "learning_sessions_credits_match"();

-- =============================================================================
-- Starting credits: 10 for every student, once, when the email is verified
-- =============================================================================

CREATE FUNCTION "users_grant_initial_credits"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO "credit_transactions" ("id", "user_id", "type", "available_change", "held_change", "idempotency_key")
    VALUES (uuidv7(), NEW."id", 'INITIAL_GRANT', 10, 0, 'initial-grant')
    ON CONFLICT DO NOTHING;
    RETURN NULL;
END;
$$;

CREATE TRIGGER "users_grant_initial_credits"
    AFTER INSERT OR UPDATE OF "email_verified_at", "role" ON "users"
    FOR EACH ROW
    WHEN (NEW."role" = 'STUDENT' AND NEW."email_verified_at" IS NOT NULL)
    EXECUTE FUNCTION "users_grant_initial_credits"();

-- Existing students. Those who haven't verified their email get theirs when they do.
INSERT INTO "credit_transactions" ("id", "user_id", "type", "available_change", "held_change", "idempotency_key")
SELECT uuidv7(), "id", 'INITIAL_GRANT', 10, 0, 'initial-grant'
  FROM "users" WHERE "role" = 'STUDENT' AND "email_verified_at" IS NOT NULL
ON CONFLICT DO NOTHING;

-- =============================================================================
-- Reviews: one per participant of a completed session, about the other one
-- =============================================================================

ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rating_range"
    CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_comment_not_blank"
    CHECK ("comment" ~ '[^[:space:]]');

CREATE FUNCTION "reviews_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'Reviews cannot be edited'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'reviews_not_editable';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM "learning_sessions" s
         WHERE s."id" = NEW."session_id" AND s."status" = 'COMPLETED'
           AND (NEW."reviewer_id", NEW."reviewee_id")
               IN ((s."learner_id", s."teacher_id"), (s."teacher_id", s."learner_id"))
    ) THEN
        RAISE EXCEPTION 'Only the participants of a completed session can review each other'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'reviews_completed_session_only';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "reviews_guard"
    BEFORE INSERT OR UPDATE ON "reviews"
    FOR EACH ROW
    EXECUTE FUNCTION "reviews_guard"();
