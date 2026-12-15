import { createHash } from "crypto";
import { ChapterRef, Verse } from "../../models/bible.model";
import type { BookRow, TranslationMeta } from "../../models/translations/define";
import { renderTranslation } from "./render";
import { KoreanChapter, koreanBookRows, koreanChapters, parseOsis, validateKoreanCorpus } from "./osis";
import type { KoreanAdmissionReport, OsisVerse } from "./osis";

export const KOREAN_TRANSLATION_ID = "kor-korean";
export const KOREAN_SOURCE_URL = "https://raw.githubusercontent.com/seven1m/open-bibles/68b2745a4373/kor-korean.osis.xml";
export const KOREAN_SOURCE_COMMIT = "68b2745a4373";
export const KOREAN_SOURCE_SIZE = 5_789_781;
export const KOREAN_SOURCE_SHA256 = "fa55e0dcd7ee1dd3cced563b1e3108c01c6bd774f095a3e773996c4b0a2e7f24";

export type VerifiedKoreanCorpus = Readonly<{
  revision: typeof KOREAN_SOURCE_COMMIT;
  sha256: typeof KOREAN_SOURCE_SHA256;
  verses: readonly Readonly<OsisVerse>[];
  report: Readonly<{
    books: number;
    chapters: number;
    verses: number;
    gaps: readonly string[];
    extras: readonly string[];
  }>;
}>;

const verifiedCorpora = new WeakSet<object>();

/** Verifies exact source bytes and returns the pinned upstream commit as the immutable revision. */
export function verifyKoreanSource(source: Buffer): { revision: string; sha256: string } {
  const sha256 = createHash("sha256").update(source).digest("hex");
  if (source.byteLength !== KOREAN_SOURCE_SIZE) {
    throw new Error(`Korean source size mismatch: expected ${KOREAN_SOURCE_SIZE} bytes.`);
  }
  if (sha256 !== KOREAN_SOURCE_SHA256) {
    throw new Error("Korean source SHA-256 mismatch.");
  }
  return { revision: KOREAN_SOURCE_COMMIT, sha256 };
}

/** Decodes, verifies, parses, and admits the exact KRV bytes before making an importable corpus. */
export function parseVerifiedKoreanSource(source: Buffer): VerifiedKoreanCorpus {
  if (source.byteLength !== KOREAN_SOURCE_SIZE) {
    throw new Error(`Korean source size mismatch: expected ${KOREAN_SOURCE_SIZE} bytes.`);
  }

  let xml: string;
  try {
    xml = new TextDecoder("utf-8", { fatal: true }).decode(source);
  } catch {
    throw new Error("Korean source is not valid UTF-8.");
  }

  const verified = verifyKoreanSource(source);
  let verses: OsisVerse[];
  try {
    verses = parseOsis(xml);
  } catch (error) {
    throw new Error(`Korean OSIS parse failed: ${(error as Error).message}`);
  }

  const report: KoreanAdmissionReport = validateKoreanCorpus(verses);
  if (report.problems.length > 0) {
    throw new Error(`Korean source admission failed:\n${report.problems.join("\n")}`);
  }

  const immutableVerses = Object.freeze(verses.map(verse => Object.freeze(verse)));
  const immutableReport = Object.freeze({
    books: report.books,
    chapters: report.chapters,
    verses: report.verses,
    gaps: Object.freeze([...report.gaps]),
    extras: Object.freeze([...report.extras]),
  });
  const corpus: VerifiedKoreanCorpus = Object.freeze({
    revision: verified.revision as typeof KOREAN_SOURCE_COMMIT,
    sha256: verified.sha256 as typeof KOREAN_SOURCE_SHA256,
    verses: immutableVerses,
    report: immutableReport,
  });
  verifiedCorpora.add(corpus);
  return corpus;
}

function assertVerifiedCorpus(corpus: VerifiedKoreanCorpus): void {
  if (!corpus || typeof corpus !== "object") {
    throw new Error("Korean corpus was not verified from the pinned source bytes.");
  }
  if (corpus.revision !== KOREAN_SOURCE_COMMIT || corpus.sha256 !== KOREAN_SOURCE_SHA256) {
    throw new Error("Korean corpus does not match the pinned KRV revision and SHA-256.");
  }
  if (!verifiedCorpora.has(corpus)) {
    throw new Error("Korean corpus was not verified from the pinned source bytes.");
  }
}

export function koreanTranslationMeta(corpus: VerifiedKoreanCorpus): TranslationMeta {
  assertVerifiedCorpus(corpus);
  return {
    id: KOREAN_TRANSLATION_ID,
    revision: corpus.revision,
    name: "Korean Revised Version",
    abbreviation: "KRV",
    language: "한국어",
    languageCode: "ko",
    textDirection: "ltr",
    attribution:
      `Source: ${KOREAN_SOURCE_URL} (commit ${KOREAN_SOURCE_COMMIT}; SHA-256 ${KOREAN_SOURCE_SHA256}). ` +
      "The source attributes a public-domain claim to the Korean Bible Society; independent rights confirmation is required before public distribution.",
  };
}

export function renderKoreanTranslation(corpus: VerifiedKoreanCorpus): string {
  assertVerifiedCorpus(corpus);
  return renderTranslation(koreanTranslationMeta(corpus), koreanBookRows([...corpus.verses]) as BookRow[], {
    source: KOREAN_SOURCE_URL,
    command: "yarn translation:korean -- <local OSIS path>",
  });
}

/** Adds the Korean module after the existing eight entries; safely repeatable and conflict-aware. */
export function registerKoreanCatalogue(source: string): string {
  const importLine = 'import korKorean from "./kor-korean";';
  const lineEnding = source.includes("\r\n") ? "\r\n" : "\n";
  const catalogueHasImport = source.includes(importLine);
  if ((source.match(new RegExp(importLine.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ?? []).length > 1) {
    throw new Error("Korean translation import appears more than once in the catalogue.");
  }
  const translationsLine = source.match(/export const translations\s*=\s*\[[^\]]*\];/)?.[0];
  const original = "export const translations = [enAsv, arbKehm, nyTccl, csBkr, eeOal, deTkw, srLatnSrp1865, esBes];";
  const appended = "export const translations = [enAsv, arbKehm, nyTccl, csBkr, eeOal, deTkw, srLatnSrp1865, esBes, korKorean];";
  const ordered = "export const translations = [enAsv, arbKehm, nyTccl, csBkr, eeOal, deTkw, korKorean, srLatnSrp1865, esBes];";
  const catalogueHasEntry = translationsLine === appended || translationsLine === ordered;
  if (catalogueHasImport !== catalogueHasEntry || (!catalogueHasImport && translationsLine !== original)) {
    throw new Error("Korean translation catalogue is incomplete or differs from the expected eight existing entries.");
  }
  if (!translationsLine) {
    throw new Error("Could not safely add Korean to the existing translation catalogue.");
  }

  const importAnchor = 'import deTkw from "./de-tkw";';
  if (!source.includes(importAnchor)) {
    throw new Error("Could not safely add Korean to the existing translation catalogue.");
  }

  let updated = source.replace(translationsLine, ordered);
  if (catalogueHasImport) updated = updated.replace(`${importLine}${lineEnding}`, "");
  return updated.replace(importAnchor, `${importAnchor}${lineEnding}${importLine}`);
}

export type KoreanChapterWriter = {
  save(ref: ChapterRef, verses: Verse[], sourceRevision?: string): Promise<void>;
};

/** Writes only source chapters, passing the pinned upstream commit as the cache key revision. */
export async function importKoreanChapters(
  corpus: VerifiedKoreanCorpus,
  repository: KoreanChapterWriter,
  concurrency = 8,
): Promise<{ chapters: number; verses: number }> {
  assertVerifiedCorpus(corpus);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("Concurrency must be a positive integer.");
  const chapters: KoreanChapter[] = koreanChapters([...corpus.verses]);
  const seen = new Set<string>();
  for (const chapter of chapters) {
    const key = `${chapter.book}/${chapter.chapter}`;
    if (seen.has(key)) throw new Error(`${chapter.book} ${chapter.chapter}: duplicate chapter`);
    seen.add(key);
    if (chapter.verses.length === 0) throw new Error(`${chapter.book} ${chapter.chapter}: no verses`);
  }

  for (let offset = 0; offset < chapters.length; offset += concurrency) {
    await Promise.all(chapters.slice(offset, offset + concurrency).map(chapter =>
      repository.save(
        { version: KOREAN_TRANSLATION_ID, book: chapter.book, chapter: chapter.chapter },
        chapter.verses,
        corpus.revision,
      ),
    ));
  }
  return {
    chapters: chapters.length,
    verses: chapters.reduce((count, chapter) => count + chapter.verses.length, 0),
  };
}
