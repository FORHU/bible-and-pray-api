-- One account's durable participation in a prayer request, shared across its rounds.
CREATE TABLE "prayer_participants" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prayer_participants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "prayer_participants_one_per_request_account" ON "prayer_participants"("request_id", "account_id");

CREATE INDEX "prayer_participants_account_id_idx" ON "prayer_participants"("account_id");

ALTER TABLE "prayer_participants" ADD CONSTRAINT "prayer_participants_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "prayer_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "prayer_participants" ADD CONSTRAINT "prayer_participants_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
