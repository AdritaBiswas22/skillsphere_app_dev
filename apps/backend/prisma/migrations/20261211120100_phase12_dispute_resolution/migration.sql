-- NOT APPLIED: Phase 12, administrators resolve disputes.
-- Business decisions approved 2026-12-11 (PHASE_12_4_DECISIONS.md). Kept outside
-- prisma/migrations until the launch, which needs its own approval. See DISPUTE_RESOLUTION_DESIGN.md.
--
-- Requires the Phase 11 SQL (docs/phase-11/credits_and_reviews.sql) first.
-- Additive: no row is changed or removed. Existing rows have no resolution, so
-- every replaced rule keeps its old meaning for them.
--
-- Lines marked "Decision <letter>" implement a business decision approved on
-- 2026-12-11 (see PHASE_12_4_DECISIONS.md).

-- =============================================================================
-- Types
-- =============================================================================

-- Decision A: an administrator may choose exactly these three outcomes.
CREATE TYPE "dispute_outcome" AS ENUM ('LEARNER_REFUNDED', 'SPLIT', 'TEACHER_PAID');

-- One value per kind of administrative action (more come with later steps).
CREATE TYPE "admin_action" AS ENUM ('DISPUTE_RESOLVED');

-- Decision H: told to both participants. Admins are told about new disputes
-- in-app with the existing SESSION_DISPUTE type, never with the reason. (Older apps show an unknown
-- type as a plain notification, so this is safe for them.)
ALTER TYPE "notification_type" ADD VALUE 'SESSION_DISPUTE_RESOLVED';

-- =============================================================================
-- The decision, on the session (one per session, written once)
-- =============================================================================

ALTER TABLE "learning_sessions"
    ADD COLUMN "dispute_resolved_at" TIMESTAMPTZ(3),
    ADD COLUMN "dispute_resolved_by_id" UUID,
    ADD COLUMN "dispute_outcome" "dispute_outcome",
    -- Decision E: required, shown to both participants.
    ADD COLUMN "dispute_resolution_note" VARCHAR(1000);

ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_dispute_resolved_by_id_fkey"
    FOREIGN KEY ("dispute_resolved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The administrators' work list: open disputes, oldest first.
CREATE INDEX "learning_sessions_open_disputes_idx" ON "learning_sessions" ("disputed_at")
    WHERE "disputed_at" IS NOT NULL AND "dispute_resolved_at" IS NULL;

-- A decision is complete, belongs to a dispute, and sets exactly the final state
-- that goes with its outcome.
-- Decision B: refund -> CANCELLED, split and teacher paid -> COMPLETED.
-- Decision D: a free session can't be split (no credits to share); "teacher paid"
-- means it took place, "refund" means it didn't, and no credit rows are written.
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_dispute_resolution_consistent"
    CHECK (
        num_nonnulls("dispute_resolved_at", "dispute_resolved_by_id", "dispute_outcome", "dispute_resolution_note") IN (0, 4)
        AND ("dispute_resolved_at" IS NULL OR (
            "disputed_at" IS NOT NULL
            AND "dispute_resolved_at" >= "disputed_at"
            AND "dispute_resolution_note" ~ '[^[:space:]]'
            AND "dispute_resolved_by_id" NOT IN ("teacher_id", "learner_id")
            AND CASE "dispute_outcome"
                WHEN 'LEARNER_REFUNDED' THEN "status" = 'CANCELLED'
                    AND "cancelled_at" = "dispute_resolved_at" AND "cancelled_by_id" IS NULL
                WHEN 'SPLIT' THEN "status" = 'COMPLETED' AND "credit_cost" > 0
                    AND "completed_at" = "dispute_resolved_at" AND "completed_by_id" IS NULL
                WHEN 'TEACHER_PAID' THEN "status" = 'COMPLETED'
                    AND "completed_at" = "dispute_resolved_at" AND "completed_by_id" IS NULL
            END
        ))
    );

-- =============================================================================
-- Existing rules, extended for resolved disputes only
-- =============================================================================

-- Was: a disputed session is always SCHEDULED. Now: until it is resolved.
ALTER TABLE "learning_sessions" DROP CONSTRAINT "learning_sessions_dispute_consistent";
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_dispute_consistent"
    CHECK (
        num_nonnulls("disputed_at", "disputed_by_id") IN (0, 2)
        AND ("disputed_by_id" IS NULL OR "disputed_by_id" IN ("teacher_id", "learner_id"))
        AND ("dispute_reason" IS NULL OR "disputed_at" IS NOT NULL)
        AND ("disputed_at" IS NULL OR (
            "disputed_at" >= "starts_at"
            AND ("status" = 'SCHEDULED') = ("dispute_resolved_at" IS NULL)
        ))
    );

-- Was (Phase 8): a cancelled session names the participant who cancelled it.
-- Now: or it was cancelled by an administrator's decision (named there instead).
ALTER TABLE "learning_sessions" DROP CONSTRAINT "learning_sessions_cancellation_consistent";
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_cancellation_consistent"
    CHECK (
        num_nonnulls("cancelled_at", "cancelled_by_id") = CASE
            WHEN "status" <> 'CANCELLED' THEN 0
            WHEN "dispute_resolved_at" IS NULL THEN 2
            ELSE 1
        END
        AND ("cancelled_by_id" IS NULL OR "cancelled_by_id" IN ("teacher_id", "learner_id"))
        AND ("cancellation_reason" IS NULL OR "status" = 'CANCELLED')
    );

-- Was: a paid session can't be cancelled after its start. Still true for the
-- participants; a decision about a started session may refund it.
ALTER TABLE "learning_sessions" DROP CONSTRAINT "learning_sessions_cancelled_before_start";
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_cancelled_before_start"
    CHECK (
        "status" <> 'CANCELLED' OR "credit_cost" = 0 OR "cancelled_at" < "starts_at"
        OR "dispute_resolved_at" IS NOT NULL
    );

-- Was: completed = both confirmed, or 24 hours after the end (or a free session
-- completed by a participant). Now also: by an administrator's decision.
ALTER TABLE "learning_sessions" DROP CONSTRAINT "learning_sessions_completion_allowed";
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_completion_allowed"
    CHECK (
        "status" <> 'COMPLETED'
        OR num_nonnulls("learner_confirmed_at", "teacher_confirmed_at") = 2
        OR "completed_at" - "ends_at" >= INTERVAL '24 hours'
        OR ("credit_cost" = 0 AND "completed_by_id" IS NOT NULL)
        OR "dispute_resolved_at" IS NOT NULL
    );

-- The credits of a session must match its state at COMMIT. New: a resolved
-- dispute pays the teacher exactly the share of its outcome, the rest goes back
-- to the learner, and nothing stays held. Everything else is unchanged.
-- Decision A: the shares (refund 0, split 1/2, teacher paid 1).
CREATE OR REPLACE FUNCTION "learning_sessions_credits_match"()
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

    IF s."dispute_resolved_at" IS NOT NULL THEN
        earned := s."credit_cost" * CASE s."dispute_outcome"
            WHEN 'TEACHER_PAID' THEN 1
            WHEN 'SPLIT' THEN 0.5
            ELSE 0
        END;
    ELSIF s."status" = 'SCHEDULED' THEN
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

-- =============================================================================
-- Only administrators decide, once, and every decision is in the audit log
-- =============================================================================

-- The decider is an administrator at the moment of the decision.
CREATE FUNCTION "learning_sessions_resolved_by_admin"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "users" u WHERE u."id" = NEW."dispute_resolved_by_id" AND u."role" = 'ADMIN'
    ) THEN
        RAISE EXCEPTION 'Only an administrator can resolve a dispute'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_sessions_resolved_by_admin';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "learning_sessions_resolved_by_admin"
    BEFORE INSERT OR UPDATE OF "dispute_resolved_by_id" ON "learning_sessions"
    FOR EACH ROW
    WHEN (NEW."dispute_resolved_by_id" IS NOT NULL)
    EXECUTE FUNCTION "learning_sessions_resolved_by_admin"();

-- Decision F: a decision is final. A later correction would be a new, separate
-- record (designed and approved later); this one is never edited.
CREATE FUNCTION "learning_sessions_resolution_is_final"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'A dispute decision cannot be changed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_sessions_resolution_is_final';
END;
$$;

CREATE TRIGGER "learning_sessions_resolution_is_final"
    BEFORE UPDATE ON "learning_sessions"
    FOR EACH ROW
    WHEN (OLD."dispute_resolved_at" IS NOT NULL
          AND (OLD."dispute_resolved_at", OLD."dispute_resolved_by_id", OLD."dispute_outcome", OLD."dispute_resolution_note")
              IS DISTINCT FROM (NEW."dispute_resolved_at", NEW."dispute_resolved_by_id", NEW."dispute_outcome", NEW."dispute_resolution_note"))
    EXECUTE FUNCTION "learning_sessions_resolution_is_final"();

-- Permanent history of administrative actions.
CREATE TABLE "admin_audit_log" (
    "id" UUID NOT NULL, -- set by the API (uuidv7), like every other table
    "admin_id" UUID NOT NULL,
    "action" "admin_action" NOT NULL,
    -- The changed record. For DISPUTE_RESOLVED: the learning session.
    "target_id" UUID NOT NULL,
    -- A snapshot of the decision. Decision E: may hold the optional private note
    -- for administrators (max 2000 characters, enforced by the API). Never
    -- passwords, tokens, email addresses or other secrets.
    "details" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_log_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admin_audit_log_details_object" CHECK (jsonb_typeof("details") = 'object')
);

ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_admin_id_fkey"
    FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "admin_audit_log_created_at_idx" ON "admin_audit_log" ("created_at");
CREATE INDEX "admin_audit_log_admin_id_created_at_idx" ON "admin_audit_log" ("admin_id", "created_at");
CREATE INDEX "admin_audit_log_target_id_idx" ON "admin_audit_log" ("target_id");
-- One decision per dispute, also in the log.
CREATE UNIQUE INDEX "admin_audit_log_one_dispute_decision_key" ON "admin_audit_log" ("target_id")
    WHERE "action" = 'DISPUTE_RESOLVED';

-- Only administrators write it, and nobody changes or deletes it.
CREATE FUNCTION "admin_audit_log_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'The admin audit log is append-only: % is not allowed', TG_OP
            USING ERRCODE = 'check_violation', CONSTRAINT = 'admin_audit_log_append_only';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = NEW."admin_id" AND u."role" = 'ADMIN') THEN
        RAISE EXCEPTION 'Only administrators appear in the admin audit log'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'admin_audit_log_admins_only';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "admin_audit_log_guard"
    BEFORE INSERT OR UPDATE OR DELETE ON "admin_audit_log"
    FOR EACH ROW
    EXECUTE FUNCTION "admin_audit_log_guard"();

CREATE TRIGGER "admin_audit_log_no_truncate"
    BEFORE TRUNCATE ON "admin_audit_log"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "admin_audit_log_guard"();

-- At COMMIT, a decision must have its audit entry, by the same administrator,
-- written in the same transaction. A decision without a trace can't be saved.
CREATE FUNCTION "learning_sessions_resolution_audited"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "admin_audit_log" a
         WHERE a."action" = 'DISPUTE_RESOLVED' AND a."target_id" = NEW."id"
           AND a."admin_id" = NEW."dispute_resolved_by_id"
    ) THEN
        RAISE EXCEPTION 'Dispute decision for session % has no audit entry', NEW."id"
            USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_sessions_resolution_audited';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "learning_sessions_resolution_audited"
    AFTER INSERT OR UPDATE OF "dispute_resolved_at" ON "learning_sessions"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW."dispute_resolved_at" IS NOT NULL)
    EXECUTE FUNCTION "learning_sessions_resolution_audited"();
