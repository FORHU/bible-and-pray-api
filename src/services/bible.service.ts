import axios from "axios";
import Joi from "joi";
import { ChapterRef, revision, ScriptureError, Verse } from "../models/bible.model";
import { chapterRepository } from "../repositories/bible.repository";

const provider = axios.create({
  baseURL: `https://cdn.jsdelivr.net/gh/wldeh/bible-api@${revision}/bibles/`,
  timeout: 5000,
  maxContentLength: 1024 * 1024,
});

const providerRow = Joi.object({
  book: Joi.string().required(),
  chapter: Joi.number().integer().positive().required(),
  verse: Joi.number().integer().positive().required(),
  text: Joi.string().trim().required(),
});
const chapterData = Joi.array().items(providerRow).min(1).unique("verse").required();

export async function fetchChapter(ref: ChapterRef): Promise<Verse[]> {
  let payload;
  try {
    const response = await provider.get(`${ref.version}/books/${ref.book}/chapters/${ref.chapter}.json`);
    payload = response.data;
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
  if (result.error || rows.some(row => row.chapter !== ref.chapter || row.book.toLowerCase().replace(/ /g, "") !== ref.book)) {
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
