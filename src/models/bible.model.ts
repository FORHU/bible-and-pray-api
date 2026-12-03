import type { CanonicalBook } from "./canon";
import { translations } from "./translations";

export { canonicalBooks, findCanonicalBook, totalVerses } from "./canon";
export type { CanonicalBook } from "./canon";
export { translations };

/** The wldeh/bible-api commit every chapter is read from. Immutable, so chapters are cached for good. */
export const revision = "1d6987e268fcadb1e96ceb487e3d365a5e837f4a";

/** A book as one translation has it: localized name, provider folder and its own chapter count. */
export type TranslationBook = CanonicalBook & { folder: string };

/** Which way a translation's text runs. */
export type TextDirection = "ltr" | "rtl";

export type Translation = {
  id: string;
  name: string;
  abbreviation: string;
  language: string;
  languageCode: string;
  /** "rtl" for Arabic and Kurdish. */
  textDirection: TextDirection;
  attribution: string;
  books: TranslationBook[];
};

/** The first translation, English (ASV): the default. */
export const defaultTranslation = translations[0];

export const findTranslation = (id: string) => translations.find(item => item.id === id);

export const findTranslationBook = (version: string, book: string) =>
  findTranslation(version)?.books.find(item => item.id === book);

/** What `/versions` sends: everything but the book table. */
export const publicTranslation = ({ books: _books, ...rest }: Translation) => rest;

/** What `/:version/books` sends for one book. */
export const publicBook = ({ folder: _folder, ...rest }: TranslationBook) => rest;

export type ChapterRef = { version: string; book: string; chapter: number };
export type Verse = { verse: number; text: string };

export class ScriptureError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}
