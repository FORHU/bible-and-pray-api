CREATE TABLE "bible_chapters" (
    "revision" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "book" TEXT NOT NULL,
    "chapter" INTEGER NOT NULL,
    "verses" JSONB NOT NULL,
    CONSTRAINT "bible_chapters_pkey" PRIMARY KEY ("revision", "version", "book", "chapter")
);
