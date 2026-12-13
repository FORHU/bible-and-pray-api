-- CreateEnum
CREATE TYPE "circle_activity_kind" AS ENUM ('prayer_asked', 'prayer_answered');

-- CreateTable
CREATE TABLE "circle_activities" (
    "id" UUID NOT NULL,
    "circle_id" UUID NOT NULL,
    "kind" "circle_activity_kind" NOT NULL,
    "actor_id" UUID NOT NULL,
    "request_id" UUID,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "circle_activities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "circle_activities_circle_id_created_at_idx" ON "circle_activities"("circle_id", "created_at");

-- AddForeignKey
ALTER TABLE "circle_activities" ADD CONSTRAINT "circle_activities_circle_id_fkey" FOREIGN KEY ("circle_id") REFERENCES "circles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_activities" ADD CONSTRAINT "circle_activities_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_activities" ADD CONSTRAINT "circle_activities_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "circle_prayer_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
