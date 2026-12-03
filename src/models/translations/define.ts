import type { Translation, TranslationBook } from "../bible.model";
import { canonicalBooks } from "../canon";

/** A translation's own facts, without its book table. */
export type TranslationMeta = Omit<Translation, "books">;

/** One book as a translation has it: canonical id, provider folder, name shown, chapter count. */
export type BookRow = [id: string, folder: string, name: string, chapters: number];

/**
 * Builds a translation from its facts and its 66 book rows. Throws when the rows are not the 66
 * canonical books in order, so a bad table fails at startup instead of serving the wrong book.
 */
export function defineTranslation(meta: TranslationMeta, rows: BookRow[]): Translation {
  if (rows.length !== canonicalBooks.length) {
    throw new Error(`${meta.id}: expected ${canonicalBooks.length} books, got ${rows.length}`);
  }
  const books: TranslationBook[] = rows.map(([id, folder, name, chapters], index) => {
    const book = canonicalBooks[index];
    if (id !== book.id) throw new Error(`${meta.id}: book ${index + 1} is ${id}, expected ${book.id}`);
    if (!Number.isInteger(chapters) || chapters < 1) throw new Error(`${meta.id}: ${id} has ${chapters} chapters`);
    return { ...book, folder, name, chapters };
  });
  return { ...meta, books };
}
