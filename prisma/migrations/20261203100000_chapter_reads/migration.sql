-- Chapters each reader marked as read, per translation. One row per reader, translation, book
-- and chapter (the primary key), so marking twice changes nothing. Deleted with the account.

-- CreateTable
CREATE TABLE "chapter_reads" (
    "user_id" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "book_id" TEXT NOT NULL,
    "chapter" INTEGER NOT NULL,
    "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chapter_reads_pkey" PRIMARY KEY ("user_id","version","book_id","chapter"),
    CONSTRAINT "chapter_reads_chapter_positive" CHECK ("chapter" > 0)
);

-- AddForeignKey
ALTER TABLE "chapter_reads" ADD CONSTRAINT "chapter_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
