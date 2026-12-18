-- CreateEnum
CREATE TYPE "device_platform" AS ENUM ('android', 'ios');

-- CreateEnum
CREATE TYPE "notification_kind" AS ENUM ('prayer_wall', 'circle_prayer');

-- CreateEnum
CREATE TYPE "notification_status" AS ENUM ('pending', 'sent', 'skipped');

-- CreateTable
CREATE TABLE "device_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "platform" "device_platform" NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "app_version" TEXT,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_settings" (
    "user_id" UUID NOT NULL,
    "time_zone" TEXT NOT NULL DEFAULT 'UTC',
    "morning_enabled" BOOLEAN NOT NULL DEFAULT false,
    "morning_time" TEXT NOT NULL DEFAULT '07:00',
    "morning_next_at" TIMESTAMP(3),
    "evening_enabled" BOOLEAN NOT NULL DEFAULT false,
    "evening_time" TEXT NOT NULL DEFAULT '20:00',
    "evening_next_at" TIMESTAMP(3),
    "prayer_enabled" BOOLEAN NOT NULL DEFAULT true,
    "reminder_prompted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "notification_outbox" (
    "id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "kind" "notification_kind" NOT NULL,
    "request_id" UUID NOT NULL,
    "circle_id" UUID,
    "actor_name" TEXT,
    "status" "notification_status" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMP(3),

    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "device_tokens_token_key" ON "device_tokens"("token");

-- CreateIndex
CREATE INDEX "device_tokens_user_id_idx" ON "device_tokens"("user_id");

-- CreateIndex
CREATE INDEX "device_tokens_last_seen_at_idx" ON "device_tokens"("last_seen_at");

-- CreateIndex
CREATE INDEX "notification_settings_morning_next_at_idx" ON "notification_settings"("morning_next_at");

-- CreateIndex
CREATE INDEX "notification_settings_evening_next_at_idx" ON "notification_settings"("evening_next_at");

-- CreateIndex
CREATE INDEX "notification_outbox_status_created_at_idx" ON "notification_outbox"("status", "created_at");

-- CreateIndex
CREATE INDEX "notification_outbox_recipient_id_request_id_sent_at_idx" ON "notification_outbox"("recipient_id", "request_id", "sent_at");

-- AddForeignKey
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
