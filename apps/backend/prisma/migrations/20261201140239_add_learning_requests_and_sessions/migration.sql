-- CreateEnum
CREATE TYPE "learning_request_status" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "learning_session_status" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "learning_requests" (
    "id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "message" VARCHAR(500),
    "proposed_starts_at" TIMESTAMPTZ(3) NOT NULL,
    "proposed_ends_at" TIMESTAMPTZ(3) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL,
    "location" VARCHAR(200),
    "status" "learning_request_status" NOT NULL DEFAULT 'PENDING',
    "response_message" VARCHAR(300),
    "responded_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "learning_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_sessions" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "teacher_id" UUID NOT NULL,
    "learner_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL,
    "location" VARCHAR(200),
    "status" "learning_session_status" NOT NULL DEFAULT 'SCHEDULED',
    "proposed_starts_at" TIMESTAMPTZ(3),
    "proposed_ends_at" TIMESTAMPTZ(3),
    "proposed_timezone" VARCHAR(64),
    "proposed_by_id" UUID,
    "proposed_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancellation_reason" VARCHAR(300),
    "completed_by_id" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "learning_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "learning_requests_recipient_id_status_created_at_idx" ON "learning_requests"("recipient_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "learning_requests_requester_id_status_created_at_idx" ON "learning_requests"("requester_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "learning_requests_id_requester_recipient_skill_key" ON "learning_requests"("id", "requester_id", "recipient_id", "skill_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_requests_one_pending_per_skill_key" ON "learning_requests"("requester_id", "recipient_id", "skill_id") WHERE (status = 'PENDING');

-- CreateIndex
CREATE UNIQUE INDEX "learning_sessions_request_id_key" ON "learning_sessions"("request_id");

-- CreateIndex
CREATE INDEX "learning_sessions_teacher_id_starts_at_idx" ON "learning_sessions"("teacher_id", "starts_at");

-- CreateIndex
CREATE INDEX "learning_sessions_learner_id_starts_at_idx" ON "learning_sessions"("learner_id", "starts_at");

-- CreateIndex
CREATE INDEX "learning_sessions_status_starts_at_idx" ON "learning_sessions"("status", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "learning_sessions_request_participants_skill_key" ON "learning_sessions"("request_id", "learner_id", "teacher_id", "skill_id");

-- AddForeignKey
ALTER TABLE "learning_requests" ADD CONSTRAINT "learning_requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_requests" ADD CONSTRAINT "learning_requests_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_requests" ADD CONSTRAINT "learning_requests_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_request_fkey" FOREIGN KEY ("request_id", "learner_id", "teacher_id", "skill_id") REFERENCES "learning_requests"("id", "requester_id", "recipient_id", "skill_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_learner_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_proposed_by_id_fkey" FOREIGN KEY ("proposed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_completed_by_id_fkey" FOREIGN KEY ("completed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Hand-written CHECK constraints (Prisma cannot express these; it ignores them,
-- so they cause no schema drift). The API enforces the same rules; these make
-- impossible states impossible even for a buggy or manual write.
-- =============================================================================

-- Requests: never to yourself; a sensible proposed time window (15 min - 4 h).
ALTER TABLE "learning_requests" ADD CONSTRAINT "learning_requests_not_self"
    CHECK ("requester_id" <> "recipient_id");
ALTER TABLE "learning_requests" ADD CONSTRAINT "learning_requests_duration_range"
    CHECK ("proposed_ends_at" - "proposed_starts_at" BETWEEN INTERVAL '15 minutes' AND INTERVAL '4 hours');

-- Request status and its timestamps always agree:
-- ACCEPTED/REJECTED have responded_at, CANCELLED has cancelled_at, PENDING has neither;
-- only a rejection may carry a response message.
ALTER TABLE "learning_requests" ADD CONSTRAINT "learning_requests_status_consistent"
    CHECK (
        ("status" IN ('ACCEPTED', 'REJECTED')) = ("responded_at" IS NOT NULL)
        AND ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)
        AND ("response_message" IS NULL OR "status" = 'REJECTED')
    );

-- Sessions: two different people; a sensible time window (15 min - 4 h).
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_not_self"
    CHECK ("teacher_id" <> "learner_id");
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_duration_range"
    CHECK ("ends_at" - "starts_at" BETWEEN INTERVAL '15 minutes' AND INTERVAL '4 hours');

-- A reschedule proposal is complete or absent, has a valid window, exists only
-- on scheduled sessions, and was made by one of the two participants.
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_proposal_consistent"
    CHECK (
        num_nonnulls("proposed_starts_at", "proposed_ends_at", "proposed_timezone", "proposed_by_id", "proposed_at") IN (0, 5)
        AND ("proposed_starts_at" IS NULL
             OR "proposed_ends_at" - "proposed_starts_at" BETWEEN INTERVAL '15 minutes' AND INTERVAL '4 hours')
        AND ("proposed_at" IS NULL OR "status" = 'SCHEDULED')
        AND ("proposed_by_id" IS NULL OR "proposed_by_id" IN ("teacher_id", "learner_id"))
    );

-- Cancellation metadata is all-or-none and matches the status exactly:
-- CANCELLED => both cancelled_at and cancelled_by_id are set;
-- any other status => both are NULL (no partial metadata).
-- The canceller is a participant; a reason only exists on a cancelled session.
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_cancellation_consistent"
    CHECK (
        num_nonnulls("cancelled_at", "cancelled_by_id") = CASE WHEN "status" = 'CANCELLED' THEN 2 ELSE 0 END
        AND ("cancelled_by_id" IS NULL OR "cancelled_by_id" IN ("teacher_id", "learner_id"))
        AND ("cancellation_reason" IS NULL OR "status" = 'CANCELLED')
    );

-- Completion metadata is all-or-none and matches the status exactly:
-- COMPLETED => both completed_at and completed_by_id are set;
-- any other status => both are NULL. The completer is a participant.
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_completion_consistent"
    CHECK (
        num_nonnulls("completed_at", "completed_by_id") = CASE WHEN "status" = 'COMPLETED' THEN 2 ELSE 0 END
        AND ("completed_by_id" IS NULL OR "completed_by_id" IN ("teacher_id", "learner_id"))
    );

-- =============================================================================
-- Database-level double-booking protection (hand-written; Prisma does not
-- manage functions or triggers, so they cause no schema drift).
--
-- No student may have two SCHEDULED sessions whose times overlap, in any
-- combination of roles (teaching in one, learning in the other). The API
-- checks this first (to answer with a clear 409), and this trigger repeats the
-- check inside the database for EVERY write path, including manual SQL.
--
-- Concurrency: both the API and the trigger first call
-- learning_sessions_lock_participants(), which takes one transaction-scoped
-- advisory lock per participant, always in the same (sorted) order, so two
-- transactions touching the same student run one after the other and the
-- second one sees the first one's committed session. Locks are released
-- automatically at COMMIT/ROLLBACK.
-- =============================================================================

-- The ONE place where scheduling lock keys are generated (the API calls this
-- same function), so the key derivation can never differ between callers.
CREATE FUNCTION "learning_sessions_lock_participants"(first_user UUID, second_user UUID)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
    -- Fixed order (lowest UUID first) prevents deadlocks between transactions
    -- that lock the same two students in opposite roles.
    PERFORM pg_advisory_xact_lock(
        hashtextextended('skillsphere:learning-session-schedule:' || LEAST(first_user, second_user)::text, 0));
    PERFORM pg_advisory_xact_lock(
        hashtextextended('skillsphere:learning-session-schedule:' || GREATEST(first_user, second_user)::text, 0));
END;
$$;

CREATE FUNCTION "learning_sessions_prevent_overlap"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."status" <> 'SCHEDULED' THEN
        RETURN NEW;
    END IF;

    PERFORM "learning_sessions_lock_participants"(NEW."teacher_id", NEW."learner_id");

    IF EXISTS (
        SELECT 1
        FROM "learning_sessions" s
        WHERE s."id" <> NEW."id"
          AND s."status" = 'SCHEDULED'
          AND (s."teacher_id" IN (NEW."teacher_id", NEW."learner_id")
               OR s."learner_id" IN (NEW."teacher_id", NEW."learner_id"))
          AND s."starts_at" < NEW."ends_at"
          AND s."ends_at" > NEW."starts_at"
    ) THEN
        RAISE EXCEPTION 'A participant already has a scheduled learning session that overlaps this time'
            USING ERRCODE = 'exclusion_violation',
                  CONSTRAINT = 'learning_sessions_no_overlap';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "learning_sessions_no_overlap"
    BEFORE INSERT OR UPDATE OF "starts_at", "ends_at", "status", "teacher_id", "learner_id"
    ON "learning_sessions"
    FOR EACH ROW
    EXECUTE FUNCTION "learning_sessions_prevent_overlap"();
