-- AlterEnum
ALTER TYPE "prayer_request_kind" ADD VALUE 'voice';

-- AlterEnum
ALTER TYPE "prayer_round_status" ADD VALUE 'answered';

-- AlterTable
ALTER TABLE "prayer_requests" ALTER COLUMN "text" DROP NOT NULL;

-- AlterTable
ALTER TABLE "prayer_rounds" ADD COLUMN     "answered_at" TIMESTAMP(3),
ADD COLUMN     "audio_key" TEXT,
ADD COLUMN     "duration_ms" INTEGER,
ADD COLUMN     "prayer_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "prayer_voices" (
    "id" UUID NOT NULL,
    "round_id" UUID NOT NULL,
    "participant_id" UUID NOT NULL,
    "audio_key" TEXT,
    "duration_ms" INTEGER NOT NULL,
    "mime_type" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,
    "audio_expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prayer_voices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prayer_saves" (
    "request_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,

    CONSTRAINT "prayer_saves_pkey" PRIMARY KEY ("user_id","request_id")
);

-- CreateIndex
CREATE INDEX "prayer_voices_audio_expires_at_idx" ON "prayer_voices"("audio_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "prayer_voices_round_id_participant_id_key" ON "prayer_voices"("round_id", "participant_id");

-- AddForeignKey
ALTER TABLE "prayer_voices" ADD CONSTRAINT "prayer_voices_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "prayer_rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prayer_voices" ADD CONSTRAINT "prayer_voices_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "prayer_participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prayer_saves" ADD CONSTRAINT "prayer_saves_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "prayer_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prayer_saves" ADD CONSTRAINT "prayer_saves_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
