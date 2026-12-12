-- AlterEnum
ALTER TYPE "prayer_round_status" ADD VALUE 'cancelled';

-- AlterTable
ALTER TABLE "prayer_rounds" ADD COLUMN     "cancelled_at" TIMESTAMP(3);
