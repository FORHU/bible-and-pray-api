import { ChapterRef, findTranslation, publicTranslation, Verse } from "../models/bible.model";
import { StoreErrors } from "../models/store.model";
import { readChapter as defaultReadChapter } from "./bible.service";

type Deps = {
  readChapter: (ref: ChapterRef) => Promise<Verse[]>;
};

/** Chapters fetched at once while building a download. */
const DOWNLOAD_CONCURRENCY = 6;

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Offline books: any signed-in reader can download any book, free, as often as they like. */
export function createStoreService({ readChapter }: Deps) {
  return {
    /**
     * The whole book in one translation, for offline reading. Free for every signed-in reader.
     */
    async download(bookId: string, version: string) {
      const translation = findTranslation(version);
      const book = translation?.books.find(b => b.id === bookId);
      if (!translation || !book) throw StoreErrors.bookNotFound();

      const numbers = Array.from({ length: book.chapters }, (_, i) => i + 1);
      const chapters = await mapLimited(numbers, DOWNLOAD_CONCURRENCY, async chapter => ({
        chapter,
        verses: await readChapter({ version, book: bookId, chapter }),
      }));
      return {
        format: "biblenprayer.book.v1",
        translation: publicTranslation(translation),
        book: { id: book.id, name: book.name, order: book.order, chapters: book.chapters },
        chapters,
        generatedAt: new Date().toISOString(),
      };
    },
  };
}

export type StoreService = ReturnType<typeof createStoreService>;

export default createStoreService({ readChapter: defaultReadChapter });
