-- Prayer Wall R1: a prayer request is a durable text thread. Its first PrayerRound is the
-- time-limited 24-hour Wall session. Expiry never deletes the request text or owner relation.

-- CreateEnum
CREATE TYPE "prayer_request_kind" AS ENUM ('text');

-- CreateEnum
CREATE TYPE "prayer_round_status" AS ENUM ('active', 'expired');

-- CreateTable
CREATE TABLE "prayer_requests" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "kind" "prayer_request_kind" NOT NULL,
    "text" TEXT NOT NULL,
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prayer_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prayer_rounds" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "status" "prayer_round_status" NOT NULL DEFAULT 'active',

    CONSTRAINT "prayer_rounds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "prayer_rounds_one_number_per_request" ON "prayer_rounds"("request_id", "number");

-- CreateIndex
CREATE INDEX "prayer_rounds_status_expires_at_idx" ON "prayer_rounds"("status", "expires_at");

-- CreateIndex
CREATE INDEX "prayer_requests_owner_id_created_at_idx" ON "prayer_requests"("owner_id", "created_at");

-- AddForeignKey
ALTER TABLE "prayer_requests" ADD CONSTRAINT "prayer_requests_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prayer_rounds" ADD CONSTRAINT "prayer_rounds_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "prayer_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "prayer_requests" ADD CONSTRAINT "prayer_requests_text_non_empty" CHECK (char_length("text") > 0);
ALTER TABLE "prayer_rounds" ADD CONSTRAINT "prayer_rounds_number_positive" CHECK ("number" > 0);
ALTER TABLE "prayer_rounds" ADD CONSTRAINT "prayer_rounds_expires_after_start" CHECK ("expires_at" > "started_at");
