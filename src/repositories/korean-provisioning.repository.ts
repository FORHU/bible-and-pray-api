import { PrismaClient } from "@prisma/client";
import koreanTranslation from "../models/translations/kor-korean";
import { assertVerifiedKoreanChapters } from "../scripts/admission/korean-import";
import type { VerifiedKoreanChapters } from "../scripts/admission/korean-import";

export type KoreanProvisioningChapter = {
  book: string;
  chapter: number;
  verses: readonly { verse: number; text: string }[];
};

export type KoreanProvisioningResult = {
  status: "provisioned" | "already_provisioned";
  chapters: number;
  verses: number;
  insertedChapters: number;
};

function chapterKey(book: string, chapter: number): string {
  return `${book}/${chapter}`;
}

function assertExpectedChapters(chapters: readonly KoreanProvisioningChapter[]): Map<string, KoreanProvisioningChapter> {
  const expected = new Map<string, KoreanProvisioningChapter>();
  for (const chapter of chapters) {
    if (!chapter.book || !Number.isSafeInteger(chapter.chapter) || chapter.chapter < 1) {
      throw new Error("Expected Korean chapter has an invalid book or chapter reference.");
    }
    const key = chapterKey(chapter.book, chapter.chapter);
    if (expected.has(key)) throw new Error(`${chapter.book} ${chapter.chapter}: duplicate expected chapter.`);
    if (!Array.isArray(chapter.verses) || chapter.verses.length === 0) {
      throw new Error(`${chapter.book} ${chapter.chapter}: expected chapter has no verse rows.`);
    }
    let previousVerse = 0;
    for (const row of chapter.verses) {
      if (!Number.isSafeInteger(row.verse) || row.verse <= previousVerse || typeof row.text !== "string") {
        throw new Error(`${chapter.book} ${chapter.chapter}: expected verse rows are invalid or out of source order.`);
      }
      previousVerse = row.verse;
    }
    expected.set(key, chapter);
  }
  return expected;
}

function matchesVerseRows(actual: unknown, expected: KoreanProvisioningChapter["verses"]): boolean {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  return actual.every((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const row = value as Record<string, unknown>;
    const keys = Object.keys(row);
    const expectedRow = expected[index];
    return keys.length === 2 && "verse" in row && "text" in row &&
      row.verse === expectedRow.verse && row.text === expectedRow.text;
  });
}

function assertRecordsMatch(
  rows: { book: string; chapter: number; verses: unknown }[],
  expected: Map<string, KoreanProvisioningChapter>,
  requireComplete: boolean,
): void {
  const found = new Set<string>();
  for (const row of rows) {
    const key = chapterKey(row.book, row.chapter);
    const chapter = expected.get(key);
    if (!chapter) throw new Error(`${row.book} ${row.chapter}: unexpected Korean chapter record.`);
    if (found.has(key)) throw new Error(`${row.book} ${row.chapter}: duplicate Korean chapter record.`);
    found.add(key);
    if (!matchesVerseRows(row.verses, chapter.verses)) {
      throw new Error(`${row.book} ${row.chapter}: existing Korean verse rows do not exactly match the pinned source.`);
    }
  }
  if (requireComplete && found.size !== expected.size) {
    const missing = [...expected.keys()].filter(key => !found.has(key));
    throw new Error(`Korean read-after-write verification is incomplete: ${missing.length} chapter records are missing.`);
  }
}

/**
 * Provisions only the pinned KRV translation/revision. Existing rows are compared before writes;
 * inserts and the full read-after-write audit share one transaction guarded by a transaction lock.
 */
export function createKoreanProvisioningRepository(prisma: PrismaClient) {
  const version = koreanTranslation.id;
  const revision = koreanTranslation.revision;
  if (!revision) throw new Error("Korean translation metadata has no pinned source revision.");

  return {
    async provision(chapters: VerifiedKoreanChapters): Promise<KoreanProvisioningResult> {
      assertVerifiedKoreanChapters(chapters);
      const expected = assertExpectedChapters(chapters);
      const verseCount = chapters.reduce((count, chapter) => count + chapter.verses.length, 0);
      if (expected.size !== 1189 || verseCount !== 31085) {
        throw new Error(`Korean provisioning input has ${expected.size} chapters and ${verseCount} verses; expected 1189 and 31085.`);
      }
      const canonicalChapterKeys = new Set(
        koreanTranslation.books.flatMap(book =>
          Array.from({ length: book.chapters }, (_, index) => chapterKey(book.id, index + 1)),
        ),
      );
      if (canonicalChapterKeys.size !== 1189 || [...expected.keys()].some(key => !canonicalChapterKeys.has(key)) ||
          [...canonicalChapterKeys].some(key => !expected.has(key))) {
        throw new Error("Korean provisioning input does not contain the exact 66-book, 1,189-chapter inventory.");
      }

      return prisma.$transaction(async transaction => {
        // A transaction-scoped lock serializes this command across processes without a schema change.
        await transaction.$queryRaw`SELECT pg_advisory_xact_lock(72491631, 682745)::text AS lock_acquired`;
        const where = { version, revision };
        const select = { book: true, chapter: true, verses: true } as const;
        const existing = await transaction.bibleChapter.findMany({ where, select });
        assertRecordsMatch(existing, expected, false);

        const existingKeys = new Set(existing.map(row => chapterKey(row.book, row.chapter)));
        const missing = chapters.filter(chapter => !existingKeys.has(chapterKey(chapter.book, chapter.chapter)));
        if (missing.length > 0) {
          await transaction.bibleChapter.createMany({
            data: missing.map(chapter => ({
              version,
              revision,
              book: chapter.book,
              chapter: chapter.chapter,
              verses: chapter.verses.map(row => ({ verse: row.verse, text: row.text })),
            })),
          });
        }

        const after = await transaction.bibleChapter.findMany({ where, select });
        assertRecordsMatch(after, expected, true);
        return {
          status: missing.length === 0 ? "already_provisioned" : "provisioned",
          chapters: expected.size,
          verses: verseCount,
          insertedChapters: missing.length,
        };
      }, { maxWait: 30000, timeout: 120000 });
    },
  };
}
