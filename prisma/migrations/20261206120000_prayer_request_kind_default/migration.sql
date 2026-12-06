-- Match PrayerRequest.kind's Prisma default without rewriting the original migration.
ALTER TABLE "prayer_requests"
    ALTER COLUMN "kind" SET DEFAULT 'text'::"prayer_request_kind";
