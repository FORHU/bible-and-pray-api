-- AlterEnum
ALTER TYPE "circle_activity_kind" ADD VALUE 'reading_changed';

-- CreateTable
CREATE TABLE "circle_reading_selections" (
    "id" UUID NOT NULL,
    "circle_id" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "book_id" TEXT NOT NULL,
    "chapter" INTEGER NOT NULL,
    "set_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "circle_reading_selections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "circle_reading_selections_circle_id_created_at_idx" ON "circle_reading_selections"("circle_id", "created_at");

-- AddForeignKey
ALTER TABLE "circle_reading_selections" ADD CONSTRAINT "circle_reading_selections_circle_id_fkey" FOREIGN KEY ("circle_id") REFERENCES "circles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_reading_selections" ADD CONSTRAINT "circle_reading_selections_set_by_id_fkey" FOREIGN KEY ("set_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
