import type { CanonicalBook } from "./canon";
import { translations } from "./translations";
import { draftTranslations } from "./translations/drafts";
import { offlineVoicesEnabled } from "./translations/offline-voices-rights";
import { seededOverrideCredit, seededOverrides } from "./translations/seeded-overrides";

export { canonicalBooks, findCanonicalBook, totalVerses } from "./canon";
export type { CanonicalBook } from "./canon";
export { translations, draftTranslations };
export { offlineVoicesEnabled };

/** The wldeh/bible-api commit every chapter is read from. Immutable, so chapters are cached for good. */
export const revision = "1d6987e268fcadb1e96ceb487e3d365a5e837f4a";

/** A book as one translation has it: localized name, provider folder and its own chapter count. */
export type TranslationBook = CanonicalBook & { folder: string };

/**
 * Where a translation's text comes from. "provider": the wldeh/bible-api mirror (cached in
 * `bible_chapters` on first read). "seeded": only the rows `yarn translation:seed` wrote from
 * `prisma/seed/bible/`; a chapter that was not seeded yet is read from its `fallback` translation.
 */
export type TextSource = "provider" | "seeded";

/** "draft": hidden from readers; only staff (admin, moderator) can list and read it. */
export type TranslationStatus = "draft" | "published";

/** Which way a translation's text runs. */
export type TextDirection = "ltr" | "rtl";

export type Translation = {
  id: string;
  /** Immutable source revision used for this translation's cached chapters. */
  revision?: string;
  name: string;
  abbreviation: string;
  language: string;
  languageCode: string;
  /** "rtl" for Arabic. */
  textDirection: TextDirection;
  attribution: string;
  /** Letters the provider's copy garbles, as found → meant ("è" → "č"); repaired in verse text when read. */
  letters?: Record<string, string>;
  /** Merged verse rows admitted by name, as "<folder> <chapter>:<first>-<last>"; served as their first verse. */
  merged?: string[];
  /** Where the text comes from; "provider" when absent. */
  source?: TextSource;
  /** "published" when absent. */
  status?: TranslationStatus;
  /**
   * Seeded translations only: the published translation whose text is served for a chapter that
   * was not seeded yet. It is read as that translation always is (its saved rows first, otherwise
   * the provider, then saved), so a seeded translation never answers an empty chapter.
   */
  fallback?: string;
  books: TranslationBook[];
};

/** The first translation, English (ASV): the default. */
export const defaultTranslation = translations[0];

/**
 * Published translations only. Everything readers reach (voice-overs, circles, reading history,
 * offline downloads) looks translations up here, so a draft does not exist for them.
 */
export const findTranslation = (id: string) => translations.find(item => item.id === id);

export const findTranslationBook = (version: string, book: string) =>
  findTranslation(version)?.books.find(item => item.id === book);

/** Published and draft translations: for the scripture routes once staff access is checked, and for storage. */
export const allTranslations: Translation[] = [...translations, ...draftTranslations];

export const findAnyTranslation = (id: string) => allTranslations.find(item => item.id === id);

export const findAnyTranslationBook = (version: string, book: string) =>
  findAnyTranslation(version)?.books.find(item => item.id === book);

export const isDraft = (translation: Translation) => translation.status === "draft";

export const isSeeded = (translation: Translation) => translation.source === "seeded";

/** Existing translations inherit the original provider revision; imported translations pin their own source. */
export const translationRevision = (version: string) => findAnyTranslation(version)?.revision ?? revision;

/** The seeded translation whose chapters override [version]'s text where it has them, if any. */
export const seededOverrideOf = (version: string): string | undefined => seededOverrides[version];

/** What `/versions` sends: everything but the book table and the repairs to the provider's copy. */
export const publicTranslation = ({ books: _books, letters: _letters, merged: _merged, revision: _revision, ...rest }: Translation) => ({
  ...rest,
  ...(seededOverrideOf(rest.id) && rest.attribution ? { attribution: `${rest.attribution} ${seededOverrideCredit}` } : {}),
  /** Whether this translation's voices can be downloaded for offline listening (see offline-voices-rights.ts). */
  offlineVoices: offlineVoicesEnabled(rest.id),
});

/** What `/:version/books` sends for one book. */
export const publicBook = ({ folder: _folder, ...rest }: TranslationBook) => rest;

export type ChapterRef = { version: string; book: string; chapter: number };
export type Verse = { verse: number; text: string };

export class ScriptureError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}
