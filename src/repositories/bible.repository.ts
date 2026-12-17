import { ChapterRef, translationRevision, Verse } from "../models/bible.model";
import { getPrisma } from "../utils/prisma";
import type { PrismaClient } from "@prisma/client";

type BibleChapterDelegate = Pick<PrismaClient["bibleChapter"], "findUnique" | "createMany">;

export function createChapterRepository(bibleChapter: BibleChapterDelegate) {
  return {
  async find(ref: ChapterRef): Promise<Verse[] | null> {
    const revision = translationRevision(ref.version);
    const row = await bibleChapter.findUnique({
      where: { revision_version_book_chapter: { revision, ...ref } },
      select: { verses: true },
    });
    // This table only stores normalized chapters written by save().
    return row ? row.verses as Verse[] : null;
  },

  async save(ref: ChapterRef, verses: Verse[], sourceRevision?: string): Promise<void> {
    const revision = sourceRevision ?? translationRevision(ref.version);
    // Two API processes can miss the same immutable chapter concurrently.
    await bibleChapter.createMany({
      data: [{ revision, ...ref, verses }],
      skipDuplicates: true,
    });
  },
  };
}

export const chapterRepository = {
  find: (ref: ChapterRef) => createChapterRepository(getPrisma().bibleChapter).find(ref),
  save: (ref: ChapterRef, verses: Verse[], sourceRevision?: string) =>
    createChapterRepository(getPrisma().bibleChapter).save(ref, verses, sourceRevision),
};
