-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "user_low_id" UUID NOT NULL,
    "user_high_id" UUID NOT NULL,
    "last_seq" INTEGER NOT NULL DEFAULT 0,
    "low_last_read_seq" INTEGER NOT NULL DEFAULT 0,
    "high_last_read_seq" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "client_message_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "conversations_user_low_id_last_message_at_idx" ON "conversations"("user_low_id", "last_message_at");

-- CreateIndex
CREATE INDEX "conversations_user_high_id_last_message_at_idx" ON "conversations"("user_high_id", "last_message_at");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_user_low_id_user_high_id_key" ON "conversations"("user_low_id", "user_high_id");

-- CreateIndex
CREATE UNIQUE INDEX "messages_conversation_id_seq_key" ON "messages"("conversation_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "messages_sender_id_client_message_id_key" ON "messages"("sender_id", "client_message_id");

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_low_id_fkey" FOREIGN KEY ("user_low_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_high_id_fkey" FOREIGN KEY ("user_high_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- Hand-written CHECK constraints (Prisma cannot express these; it ignores them,
-- so they cause no schema drift). The API enforces the same rules; these make
-- impossible states impossible even for a buggy or manual write.
-- =============================================================================

-- The pair is stored in a fixed order. Together with the unique (low, high)
-- index this means ONE conversation per two students, and never one with yourself.
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_ordered_pair"
    CHECK ("user_low_id" < "user_high_id");

-- The message counter is never negative, and both read watermarks stay
-- between 0 and the latest message number (nobody can "read" a future message).
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_read_watermarks"
    CHECK (
        "last_seq" >= 0
        AND "low_last_read_seq" BETWEEN 0 AND "last_seq"
        AND "high_last_read_seq" BETWEEN 0 AND "last_seq"
    );

-- "Has messages" and "has a last-message time" always agree.
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_last_message_consistent"
    CHECK (("last_seq" = 0) = ("last_message_at" IS NULL));

-- Message numbers start at 1.
ALTER TABLE "messages" ADD CONSTRAINT "messages_seq_positive"
    CHECK ("seq" >= 1);

-- A message contains at least one non-whitespace character (max length is the VARCHAR(2000)).
ALTER TABLE "messages" ADD CONSTRAINT "messages_body_not_blank"
    CHECK ("body" ~ '[^[:space:]]');

-- =============================================================================
-- Guard triggers (hand-written; Prisma does not manage functions or triggers,
-- so they cause no schema drift). They enforce rules that need the previous
-- row, another table, or the end of the transaction, which CHECKs cannot see.
--
-- How a message number is allocated and used (all in ONE transaction):
--   1. UPDATE "conversations" SET "last_seq" = "last_seq" + 1, ...
--        WHERE "id" = $1 RETURNING "last_seq";
--      The UPDATE locks the conversation row until COMMIT/ROLLBACK, so
--      concurrent senders to the same conversation queue up one by one.
--   2. INSERT INTO "messages" (..., "seq") VALUES (..., <that number>);
--      Accepted only if "seq" equals the conversation's current "last_seq".
--   3. At COMMIT, a deferred check confirms every number allocated in the
--      transaction has its message; otherwise the COMMIT fails and the whole
--      transaction (counter increment included) is rolled back.
-- Result: after every commit, a conversation with last_seq = N holds exactly
-- the messages 1..N - no gaps, no duplicates, no reused or invented numbers.
-- =============================================================================

-- Conversations: a new one starts empty; its id and participants never change;
-- the counter only moves forward, one number per update; read watermarks only
-- move forward (receipts cannot be "unread").
CREATE FUNCTION "conversations_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."last_seq" <> 0 THEN
            RAISE EXCEPTION 'A new conversation must start without messages'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'conversations_start_empty';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW."id" <> OLD."id"
       OR NEW."user_low_id" <> OLD."user_low_id"
       OR NEW."user_high_id" <> OLD."user_high_id" THEN
        RAISE EXCEPTION 'The id and participants of a conversation cannot change'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'conversations_identity_fixed';
    END IF;
    IF NEW."last_seq" <> OLD."last_seq" AND NEW."last_seq" <> OLD."last_seq" + 1 THEN
        RAISE EXCEPTION 'The message counter can only move forward one number at a time'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'conversations_seq_single_step';
    END IF;
    IF NEW."low_last_read_seq" < OLD."low_last_read_seq"
       OR NEW."high_last_read_seq" < OLD."high_last_read_seq" THEN
        RAISE EXCEPTION 'Read receipts can only move forward'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'conversations_read_forward_only';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "conversations_guard"
    BEFORE INSERT OR UPDATE ON "conversations"
    FOR EACH ROW
    EXECUTE FUNCTION "conversations_guard"();

-- Deferred check, run at COMMIT for every counter increment made in the
-- transaction: the number that was allocated must have a stored message.
-- An increment without its message therefore can never be committed.
CREATE FUNCTION "conversations_seq_has_message"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "messages"
        WHERE "conversation_id" = NEW."id" AND "seq" = NEW."last_seq"
    ) THEN
        RAISE EXCEPTION 'Message number % was allocated on conversation % but no message was stored',
            NEW."last_seq", NEW."id"
            USING ERRCODE = 'check_violation', CONSTRAINT = 'conversations_seq_has_message';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "conversations_seq_has_message"
    AFTER UPDATE OF "last_seq" ON "conversations"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW."last_seq" > OLD."last_seq")
    EXECUTE FUNCTION "conversations_seq_has_message"();

-- Messages, on INSERT: the sender must be one of the conversation's two
-- participants, and the message must use exactly the number currently
-- allocated on the conversation (seq = last_seq). Older numbers are already
-- taken (unique index) or fail this check; future numbers fail this check.
CREATE FUNCTION "messages_insert_guard"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    conv RECORD;
BEGIN
    SELECT "user_low_id", "user_high_id", "last_seq" INTO conv
    FROM "conversations" WHERE "id" = NEW."conversation_id";
    IF NOT FOUND THEN
        -- Let the foreign key report the missing conversation.
        RETURN NEW;
    END IF;

    IF NEW."sender_id" <> conv."user_low_id" AND NEW."sender_id" <> conv."user_high_id" THEN
        RAISE EXCEPTION 'The sender is not a participant of this conversation'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'messages_sender_is_participant';
    END IF;
    IF NEW."seq" <> conv."last_seq" THEN
        RAISE EXCEPTION 'A message must use the number just allocated on its conversation'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'messages_seq_allocated';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "messages_insert_guard"
    BEFORE INSERT ON "messages"
    FOR EACH ROW
    EXECUTE FUNCTION "messages_insert_guard"();

-- Messages are append-only: UPDATE, DELETE and TRUNCATE are always refused.
-- (Row-level for UPDATE/DELETE, so a statement that matches no message rows
-- is a harmless no-op; statement-level for TRUNCATE, which skips row triggers.)
CREATE FUNCTION "messages_append_only"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Messages are append-only: % is not allowed', TG_OP
        USING ERRCODE = 'check_violation', CONSTRAINT = 'messages_append_only';
    RETURN NULL; -- never reached
END;
$$;

CREATE TRIGGER "messages_append_only"
    BEFORE UPDATE OR DELETE ON "messages"
    FOR EACH ROW
    EXECUTE FUNCTION "messages_append_only"();

CREATE TRIGGER "messages_no_truncate"
    BEFORE TRUNCATE ON "messages"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "messages_append_only"();
