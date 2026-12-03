import { PrismaClient } from "@prisma/client";
import { ChapterRef, findTranslation, findTranslationBook, ScriptureError } from "../models/bible.model";
import { getPrisma } from "../utils/prisma";

/** One book's read chapters, in order. */
export type BookReading = { id: string; chapters: number[] };
export type ReadingProgress = { version: string; books: BookReading[] };

type Deps = { db: () => PrismaClient };

/**
 * The chapters each reader marked as read, per translation. This is the reader's own progress and
 * has nothing to do with voice-overs: a book is as far along as its chapters marked read.
 * The reader is always the signed-in user; marking is idempotent (the primary key).
 */
export function createReadingService({ db }: Deps) {
  /** The translation's book, or 404 when the translation lacks the book or the chapter. */
  function bookOf({ version, book, chapter }: ChapterRef) {
    const entry = findTranslationBook(version, book);
    if (!entry || chapter > entry.chapters) throw new ScriptureError(404, "Book or chapter not found.");
    return entry;
  }

  async function chaptersIn(userId: string, version: string, bookId: string): Promise<BookReading> {
    const rows = await db().chapterRead.findMany({
      where: { userId, version, bookId },
      select: { chapter: true },
      orderBy: { chapter: "asc" },
    });
    return { id: bookId, chapters: rows.map(row => row.chapter) };
  }

  return {
    async progress(userId: string, version: string): Promise<ReadingProgress> {
      const translation = findTranslation(version);
      if (!translation) throw new ScriptureError(404, "Version not found.");
      const rows = await db().chapterRead.findMany({
        where: { userId, version },
        select: { bookId: true, chapter: true },
        orderBy: { chapter: "asc" },
      });
      const byBook = new Map<string, number[]>();
      for (const row of rows) byBook.set(row.bookId, [...(byBook.get(row.bookId) ?? []), row.chapter]);
      return {
        version,
        books: translation.books.filter(book => byBook.has(book.id)).map(book => ({ id: book.id, chapters: byBook.get(book.id)! })),
      };
    },

    async mark(userId: string, ref: ChapterRef): Promise<BookReading> {
      const book = bookOf(ref);
      await db().chapterRead.upsert({
        where: { userId_version_bookId_chapter: { userId, version: ref.version, bookId: book.id, chapter: ref.chapter } },
        create: { userId, version: ref.version, bookId: book.id, chapter: ref.chapter },
        update: {},
      });
      return chaptersIn(userId, ref.version, book.id);
    },

    async unmark(userId: string, ref: ChapterRef): Promise<BookReading> {
      const book = bookOf(ref);
      await db().chapterRead.deleteMany({ where: { userId, version: ref.version, bookId: book.id, chapter: ref.chapter } });
      return chaptersIn(userId, ref.version, book.id);
    },
  };
}

export type ReadingService = ReturnType<typeof createReadingService>;

export default createReadingService({ db: getPrisma });
