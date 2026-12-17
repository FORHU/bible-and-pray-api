-- AlterTable
ALTER TABLE "voice_overs" ADD COLUMN     "offline_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "offline_key" TEXT,
ADD COLUMN     "offline_mime_type" TEXT,
ADD COLUMN     "offline_sha256" TEXT,
ADD COLUMN     "offline_size_bytes" INTEGER,
ADD COLUMN     "sha256" TEXT;

-- CreateTable
CREATE TABLE "voice_manifest_fetches" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "book_id" TEXT NOT NULL,
    "items" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_manifest_fetches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "voice_manifest_fetches_user_id_created_at_idx" ON "voice_manifest_fetches"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "voice_manifest_fetches_version_book_id_created_at_idx" ON "voice_manifest_fetches"("version", "book_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "voice_overs_offline_key_key" ON "voice_overs"("offline_key");

-- AddForeignKey
ALTER TABLE "voice_manifest_fetches" ADD CONSTRAINT "voice_manifest_fetches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

