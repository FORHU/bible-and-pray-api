import axios from "axios";
import Joi from "joi";
import { ChapterRef, findTranslationBook, revision, ScriptureError, Verse } from "../models/bible.model";
import { chapterRepository } from "../repositories/bible.repository";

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
  const book = findTranslationBook(ref.version, ref.book);
  if (!book) throw new ScriptureError(404, "Book or chapter not found.");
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

  const result = chapterData.validate(payload?.data);
  const rows: (Verse & { book: string; chapter: number })[] = result.value;
  if (result.error || rows.some(row => row.chapter !== ref.chapter || !sameBook(row.book, book.folder))) {
    throw new ScriptureError(502, "Invalid chapter from scripture provider.");
  }
  return rows.map(({ verse, text }) => ({ verse, text })).sort((a, b) => a.verse - b.verse);
}

export function createChapterReader(repository = chapterRepository, fetch = fetchChapter) {
  const pending = new Map<string, Promise<Verse[]>>();

  async function load(ref: ChapterRef) {
    const saved = await repository.find(ref);
    if (saved !== null) return saved;
    const verses = await fetch(ref);
    await repository.save(ref, verses);
    return verses;
  }

  return (ref: ChapterRef): Promise<Verse[]> => {
    const key = `${ref.version}/${ref.book}/${ref.chapter}`;
    let reading = pending.get(key);
    if (!reading) {
      reading = load(ref).finally(() => pending.delete(key));
      pending.set(key, reading);
    }
    return reading;
  };
}

export const readChapter = createChapterReader();
