-- Phase 3: authentication. Additive only - no table, column or row is deleted.

-- CreateEnum
CREATE TYPE "one_time_token_purpose" AS ENUM ('EMAIL_VERIFICATION', 'PASSWORD_RESET');

-- CreateEnum
CREATE TYPE "refresh_token_revoke_reason" AS ENUM ('ROTATED', 'LOGOUT', 'LOGOUT_ALL', 'REUSE_DETECTED', 'PASSWORD_RESET');

-- AlterTable (hand-edited): add full_name in three safe steps so existing profiles keep working.
-- 1. Add the column as optional.
ALTER TABLE "profiles" ADD COLUMN "full_name" VARCHAR(120);

-- 2. Fill it for existing profiles from first + last name (falling back to the display name).
UPDATE "profiles"
SET "full_name" = left(
    COALESCE(NULLIF(btrim(concat_ws(' ', "first_name", "last_name")), ''), "display_name"),
    120
);

-- 3. Now every row has a value, so it can be required. First/last name become optional.
ALTER TABLE "profiles"
    ALTER COLUMN "full_name" SET NOT NULL,
    ALTER COLUMN "first_name" DROP NOT NULL,
    ALTER COLUMN "last_name" DROP NOT NULL;

-- AlterTable
ALTER TABLE "refresh_tokens" ADD COLUMN     "revoked_reason" "refresh_token_revoke_reason";

-- CreateTable
CREATE TABLE "one_time_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "purpose" "one_time_token_purpose" NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "one_time_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "one_time_tokens_token_hash_key" ON "one_time_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "one_time_tokens_user_id_purpose_created_at_idx" ON "one_time_tokens"("user_id", "purpose", "created_at");

-- CreateIndex
CREATE INDEX "one_time_tokens_expires_at_idx" ON "one_time_tokens"("expires_at");

-- AddForeignKey
ALTER TABLE "one_time_tokens" ADD CONSTRAINT "one_time_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- =============================================================================
-- Hand-written CHECK constraints
-- =============================================================================

-- Only SHA-256 hex digests of emailed tokens may be stored - never the raw token.
ALTER TABLE "one_time_tokens" ADD CONSTRAINT "one_time_tokens_token_hash_sha256"
    CHECK ("token_hash" ~ '^[0-9a-f]{64}$');

-- A revoked refresh token always records why, and only revoked tokens have a reason.
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_revoked_reason_consistent"
    CHECK (("revoked_at" IS NULL) = ("revoked_reason" IS NULL));

-- A full name cannot be blank.
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_full_name_not_blank"
    CHECK (length(btrim("full_name")) > 0);
