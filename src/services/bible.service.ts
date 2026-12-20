import axios from "axios";
import Joi from "joi";
import { ChapterRef, findAnyTranslation, findTranslation, findTranslationBook, isSeeded, revision, ScriptureError, seededOverrideOf, Translation, Verse } from "../models/bible.model";
import { chapterRepository } from "../repositories/bible.repository";
import koreanTranslation from "../models/translations/kor-korean";
import { koreanBibleService } from "./korean-bible.service";

const mirror = (baseURL: string) => axios.create({ baseURL, timeout: 5000, maxContentLength: 1024 * 1024 });

/**
 * Two mirrors of the same pinned (immutable) revision. jsDelivr refuses files it has not cached yet
 * for repositories over 50 MB, as wldeh/bible-api is, so raw GitHub serves whatever it refuses.
 */
const jsdelivr = mirror(`https://cdn.jsdelivr.net/gh/wldeh/bible-api@${revision}/bibles/`);
const rawGithub = mirror(`https://raw.githubusercontent.com/wldeh/bible-api/${revision}/bibles/`);

const providerRow = Joi.object({
  book: Joi.string().required(),
  chapter: Joi.number().integer().positive().required(),
  verse: Joi.number().integer().positive().required(),
  text: Joi.string().trim().required(),
});
const chapterData = Joi.array().items(providerRow).min(1).unique("verse").required();

/** "1. Mose" and "1.mose", "Song of Solomon" and "songofsolomon" name the same book. */
const sameBook = (a: string, b: string) => {
  const key = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s/g, "");
  return key(a) === key(b);
};

/** Replaces each garbled letter of [text] by the one meant; [letters] maps found → meant. */
export const repairLetters = (text: string, letters?: Record<string, string>) =>
  letters ? [...text].map(ch => letters[ch] ?? ch).join("") : text;

/**
 * Applies a translation's admitted repairs to a provider chapter's rows, before they are checked:
 * a merged row it was admitted with ("25-26") takes its first verse number, and garbled letters in
 * the verse text are repaired. Anything else is left for validation to judge.
 */
export function normalizeRows(
  data: unknown,
  folder: string,
  chapter: number,
  repairs: Pick<Translation, "letters" | "merged">,
): unknown {
  if (!Array.isArray(data)) return data;
  const merged = new Set((repairs.merged ?? []).map(entry => entry.normalize("NFC")));
  return data.map(row => {
    if (typeof row !== "object" || row === null) return row;
    const { verse, text } = row as { verse?: unknown; text?: unknown };
    const range = typeof verse === "string" ? /^(\d+)-\d+$/.exec(verse) : null;
    const admitted = range !== null && merged.has(`${folder} ${chapter}:${verse}`.normalize("NFC"));
    return {
      ...row,
      ...(admitted ? { verse: range[1] } : {}),
      ...(typeof text === "string" ? { text: repairLetters(text, repairs.letters) } : {}),
    };
  });
}

/** GETs a path under the provider's `bibles/` root. Tests pass their own. */
export type ProviderGet = (path: string) => Promise<{ data: unknown }>;

/** Tries [primary], then [fallback] for any failure except a genuine 404 (a missing chapter). */
export const createProviderGet =
  (primary: ProviderGet, fallback: ProviderGet): ProviderGet =>
  async path => {
    try {
      return await primary(path);
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 404) throw error;
      return fallback(path);
    }
  };

/** The pinned revision's two mirrors, as the API and the admission script read them. */
export const providerGet = createProviderGet(
  path => jsdelivr.get(path),
  path => rawGithub.get(path),
);

export async function fetchChapter(ref: ChapterRef, get: ProviderGet = providerGet): Promise<Verse[]> {
  const translation = findTranslation(ref.version);
  const book = findTranslationBook(ref.version, ref.book);
  if (!translation || !book) throw new ScriptureError(404, "Book or chapter not found.");
  let payload: { data?: unknown } | undefined;
  try {
    const response = await get(
      `${encodeURIComponent(ref.version)}/books/${encodeURIComponent(book.folder)}/chapters/${ref.chapter}.json`,
    );
    payload = response.data as typeof payload;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      throw new ScriptureError(404, "Chapter not found.");
    }
    if (axios.isAxiosError(error) && ["ECONNABORTED", "ETIMEDOUT"].includes(error.code ?? "")) {
      throw new ScriptureError(504, "Scripture provider timed out.");
    }
    throw new ScriptureError(502, "Scripture provider unavailable.");
  }

  const result = chapterData.validate(normalizeRows(payload?.data, book.folder, ref.chapter, translation));
  const rows: (Verse & { book: string; chapter: number })[] = result.value;
  if (result.error || rows.some(row => row.chapter !== ref.chapter || !sameBook(row.book, book.folder))) {
    throw new ScriptureError(502, "Invalid chapter from scripture provider.");
  }
  return rows.map(({ verse, text }) => ({ verse, text })).sort((a, b) => a.verse - b.verse);
}

type ChapterRows = Pick<typeof chapterRepository, "find">;

/**
 * Our seeded text for [ref] when its translation is overridden by a seeded one (seeded-overrides.ts)
 * and that one has the chapter; null otherwise. Seeded rows are only ever written by the seeder.
 */
export const createSeededOverrideReader =
  (repository: ChapterRows = chapterRepository) =>
  async (ref: ChapterRef): Promise<Verse[] | null> => {
    const seeded = seededOverrideOf(ref.version);
    return seeded ? repository.find({ ...ref, version: seeded }) : null;
  };

export function createChapterReader(
  repository = chapterRepository,
  fetch = fetchChapter,
  korean = koreanBibleService,
) {
  const pending = new Map<string, Promise<Verse[]>>();
  const seededOverride = createSeededOverrideReader(repository);

  async function load(ref: ChapterRef) {
    // Our seeded text overrides the translation's own text wherever we have the chapter.
    const seeded = await seededOverride(ref);
    if (seeded !== null) return seeded;
    if (ref.version === koreanTranslation.id) return korean.readChapter(ref);
    const saved = await repository.find(ref);
    if (saved !== null) return saved;
    const translation = findAnyTranslation(ref.version);
    if (translation && isSeeded(translation)) {
      // A seeded chapter that was not seeded yet is read from the translation's fallback, the way
      // that translation is always read: its saved rows, otherwise the provider, then saved under
      // the fallback's own id. Nothing is saved under the seeded id, so its rows stay ours alone.
      const fallback = translation.fallback ? findTranslation(translation.fallback) : undefined;
      if (!fallback || isSeeded(fallback)) throw new ScriptureError(404, "This chapter is not translated yet.");
      return read({ ...ref, version: fallback.id });
    }
    const verses = await fetch(ref);
    await repository.save(ref, verses);
    return verses;
  }

  function read(ref: ChapterRef): Promise<Verse[]> {
    const key = `${ref.version}/${ref.book}/${ref.chapter}`;
    let reading = pending.get(key);
    if (!reading) {
      reading = load(ref).finally(() => pending.delete(key));
      pending.set(key, reading);
    }
    return reading;
  }

  return read;
}

export const readChapter = createChapterReader();
export const readSeededOverride = createSeededOverrideReader();
