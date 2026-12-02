import { ChapterRef, revision, Verse } from "../models/bible.model";
import { getPrisma } from "../utils/prisma";

export const chapterRepository = {
  async find(ref: ChapterRef): Promise<Verse[] | null> {
    const row = await getPrisma().bibleChapter.findUnique({
      where: { revision_version_book_chapter: { revision, ...ref } },
      select: { verses: true },
    });
    // This table only stores normalized chapters written by save().
    return row ? row.verses as Verse[] : null;
  },

  async save(ref: ChapterRef, verses: Verse[]): Promise<void> {
    // Two API processes can miss the same immutable chapter concurrently.
    await getPrisma().bibleChapter.createMany({
      data: [{ revision, ...ref, verses }],
      skipDuplicates: true,
    });
  },
};
