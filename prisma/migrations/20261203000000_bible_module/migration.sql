-- CreateEnum
CREATE TYPE "role" AS ENUM ('admin', 'moderator');

-- CreateEnum
CREATE TYPE "voice_over_status" AS ENUM ('active', 'flagged', 'under_review', 'approved', 'removed');

-- CreateEnum
CREATE TYPE "report_reason" AS ENUM ('profanity', 'unclear', 'wrong_verse', 'inappropriate', 'other');

-- CreateEnum
CREATE TYPE "moderation_action_type" AS ENUM ('flagged', 'under_review', 'approved', 'removed');

-- CreateEnum
CREATE TYPE "purchase_status" AS ENUM ('pending', 'completed', 'failed', 'cancelled', 'refunded', 'refund_required');

-- CreateEnum
CREATE TYPE "entitlement_status" AS ENUM ('active', 'revoked');

-- CreateTable
CREATE TABLE "user_roles" (
    "user_id" UUID NOT NULL,
    "role" "role" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","role")
);

-- CreateTable
CREATE TABLE "voice_overs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "book_id" TEXT NOT NULL,
    "chapter" INTEGER NOT NULL,
    "verse" INTEGER NOT NULL,
    "live" BOOLEAN DEFAULT true,
    "status" "voice_over_status" NOT NULL DEFAULT 'active',
    "report_count" INTEGER NOT NULL DEFAULT 0,
    "audio_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "flagged_at" TIMESTAMP(3),
    "removed_at" TIMESTAMP(3),

    CONSTRAINT "voice_overs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "voice_over_reports" (
    "id" UUID NOT NULL,
    "voice_over_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "reason" "report_reason" NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_over_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_actions" (
    "id" UUID NOT NULL,
    "voice_over_id" UUID NOT NULL,
    "actor_id" UUID,
    "action" "moderation_action_type" NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "moderation_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_prices" (
    "book_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_prices_pkey" PRIMARY KEY ("book_id")
);

-- CreateTable
CREATE TABLE "book_purchases" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "book_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_payment_id" TEXT,
    "status" "purchase_status" NOT NULL DEFAULT 'pending',
    "open_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "book_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_entitlements" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "book_id" TEXT NOT NULL,
    "purchase_id" UUID NOT NULL,
    "status" "entitlement_status" NOT NULL DEFAULT 'active',
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "book_entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "purchase_id" UUID,
    "status" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "voice_overs_audio_key_key" ON "voice_overs"("audio_key");

-- CreateIndex
CREATE INDEX "voice_overs_version_book_id_chapter_idx" ON "voice_overs"("version", "book_id", "chapter");

-- CreateIndex
CREATE INDEX "voice_overs_status_idx" ON "voice_overs"("status");

-- CreateIndex
CREATE UNIQUE INDEX "voice_overs_one_per_verse" ON "voice_overs"("version", "book_id", "chapter", "verse", "live");

-- CreateIndex
CREATE UNIQUE INDEX "voice_overs_one_per_user_book" ON "voice_overs"("user_id", "book_id", "live");

-- CreateIndex
CREATE INDEX "voice_over_reports_voice_over_id_idx" ON "voice_over_reports"("voice_over_id");

-- CreateIndex
CREATE UNIQUE INDEX "voice_over_reports_one_per_user" ON "voice_over_reports"("voice_over_id", "reporter_id");

-- CreateIndex
CREATE INDEX "moderation_actions_voice_over_id_idx" ON "moderation_actions"("voice_over_id");

-- CreateIndex
CREATE INDEX "moderation_actions_action_created_at_idx" ON "moderation_actions"("action", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "book_purchases_open_key_key" ON "book_purchases"("open_key");

-- CreateIndex
CREATE INDEX "book_purchases_user_id_book_id_idx" ON "book_purchases"("user_id", "book_id");

-- CreateIndex
CREATE UNIQUE INDEX "book_purchases_provider_provider_payment_id_key" ON "book_purchases"("provider", "provider_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "book_entitlements_purchase_id_key" ON "book_entitlements"("purchase_id");

-- CreateIndex
CREATE UNIQUE INDEX "book_entitlements_one_per_user_book" ON "book_entitlements"("user_id", "book_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_events_provider_event_id_key" ON "payment_events"("provider", "event_id");

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_overs" ADD CONSTRAINT "voice_overs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_over_reports" ADD CONSTRAINT "voice_over_reports_voice_over_id_fkey" FOREIGN KEY ("voice_over_id") REFERENCES "voice_overs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_over_reports" ADD CONSTRAINT "voice_over_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_voice_over_id_fkey" FOREIGN KEY ("voice_over_id") REFERENCES "voice_overs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_purchases" ADD CONSTRAINT "book_purchases_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_entitlements" ADD CONSTRAINT "book_entitlements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_entitlements" ADD CONSTRAINT "book_entitlements_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "book_purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity rules Prisma cannot express in schema.prisma.
-- `live` is TRUE or NULL, never FALSE: NULL is what lets a removed recording release its slots.
ALTER TABLE "voice_overs" ADD CONSTRAINT "voice_overs_live_true_or_null" CHECK ("live" IS NULL OR "live" = TRUE);
-- A recording holds its slots exactly while it is not removed.
ALTER TABLE "voice_overs" ADD CONSTRAINT "voice_overs_live_matches_status" CHECK (("status" = 'removed') = ("live" IS NULL));
ALTER TABLE "voice_overs" ADD CONSTRAINT "voice_overs_position_positive" CHECK ("chapter" > 0 AND "verse" > 0);
ALTER TABLE "voice_overs" ADD CONSTRAINT "voice_overs_report_count_non_negative" CHECK ("report_count" >= 0);
-- Only "Other" carries a free-text explanation, at most 500 characters.
ALTER TABLE "voice_over_reports" ADD CONSTRAINT "voice_over_reports_description_length" CHECK ("description" IS NULL OR char_length("description") <= 500);
ALTER TABLE "book_prices" ADD CONSTRAINT "book_prices_amount_non_negative" CHECK ("amount_cents" >= 0);
ALTER TABLE "book_prices" ADD CONSTRAINT "book_prices_currency_iso" CHECK ("currency" ~ '^[A-Z]{3}$');
-- A pending purchase holds the open key; every other status has released it.
ALTER TABLE "book_purchases" ADD CONSTRAINT "book_purchases_open_key_while_pending" CHECK (("status" = 'pending') = ("open_key" IS NOT NULL));

-- Starting prices: every book $0.99 until an admin changes it (PUT /v1/admin/store/books/:bookId/price).
INSERT INTO "book_prices" ("book_id", "amount_cents", "currency", "active", "updated_at")
SELECT book_id, 99, 'USD', TRUE, CURRENT_TIMESTAMP
FROM unnest(ARRAY[
  'genesis','exodus','leviticus','numbers','deuteronomy','joshua','judges','ruth','1samuel','2samuel',
  '1kings','2kings','1chronicles','2chronicles','ezra','nehemiah','esther','job','psalms','proverbs',
  'ecclesiastes','songofsolomon','isaiah','jeremiah','lamentations','ezekiel','daniel','hosea','joel','amos',
  'obadiah','jonah','micah','nahum','habakkuk','zephaniah','haggai','zechariah','malachi','matthew',
  'mark','luke','john','acts','romans','1corinthians','2corinthians','galatians','ephesians','philippians',
  'colossians','1thessalonians','2thessalonians','1timothy','2timothy','titus','philemon','hebrews','james','1peter',
  '2peter','1john','2john','3john','jude','revelation'
]) AS book_id;
