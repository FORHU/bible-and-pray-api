-- CreateTable
CREATE TABLE "recording_agreements" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_at" TIMESTAMP(3),

    CONSTRAINT "recording_agreements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recording_agreements_version_withdrawn_at_idx" ON "recording_agreements"("version", "withdrawn_at");

-- CreateIndex
CREATE UNIQUE INDEX "recording_agreements_one_per_user_version" ON "recording_agreements"("user_id", "version");

-- AddForeignKey
ALTER TABLE "recording_agreements" ADD CONSTRAINT "recording_agreements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

