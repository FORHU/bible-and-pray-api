-- CreateEnum
CREATE TYPE "circle_prayer_request_status" AS ENUM ('open', 'answered');

-- CreateTable
CREATE TABLE "circle_prayer_requests" (
    "id" UUID NOT NULL,
    "circle_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "status" "circle_prayer_request_status" NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answered_at" TIMESTAMP(3),

    CONSTRAINT "circle_prayer_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "circle_prayer_marks" (
    "request_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "circle_prayer_marks_pkey" PRIMARY KEY ("request_id","user_id")
);

-- CreateTable
CREATE TABLE "circle_prayer_saves" (
    "request_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "circle_prayer_saves_pkey" PRIMARY KEY ("user_id","request_id")
);

-- CreateIndex
CREATE INDEX "circle_prayer_requests_circle_id_created_at_idx" ON "circle_prayer_requests"("circle_id", "created_at");

-- AddForeignKey
ALTER TABLE "circle_prayer_requests" ADD CONSTRAINT "circle_prayer_requests_circle_id_fkey" FOREIGN KEY ("circle_id") REFERENCES "circles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_prayer_requests" ADD CONSTRAINT "circle_prayer_requests_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_prayer_marks" ADD CONSTRAINT "circle_prayer_marks_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "circle_prayer_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_prayer_marks" ADD CONSTRAINT "circle_prayer_marks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_prayer_saves" ADD CONSTRAINT "circle_prayer_saves_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "circle_prayer_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_prayer_saves" ADD CONSTRAINT "circle_prayer_saves_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
