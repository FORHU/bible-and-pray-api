import { canonicalOsisReferenceInventory, canonicalOsisVerseLimit } from "../models/canonical-reference-inventory";
import { ScriptureError, Verse } from "../models/bible.model";
import koreanTranslation from "../models/translations/kor-korean";
import {
  createKoreanCanonicalCrosswalkIndex,
  KOREAN_APPROVED_SOURCE_OVERRIDES,
  KOREAN_REFERENCE_GAPS,
} from "../models/translations/korean-canonical-crosswalk";
import type { KoreanCanonicalCrosswalkIndex, KoreanReference } from "../models/translations/korean-canonical-crosswalk";
import { koreanBibleRepository } from "../repositories/korean-bible.repository";
import type { KoreanStoredChapter } from "../repositories/korean-bible.repository";

type StoredKoreanVerse = Readonly<{ verse: number; text: string }>;
type SourceVerse = Readonly<{ book: string; chapter: number; verse: number; text: string }>;
type Repository = { findAll: () => Promise<readonly KoreanStoredChapter[]> };

type KoreanSourceResponseRow = Readonly<{
  verse: number;
  text: string;
  sourceReference: KoreanReference;
  canonicalReferences: readonly KoreanReference[];
}>;

export type KoreanChapterResponse = Readonly<{
  referenceSystem: "source";
  sourceRevision: string;
  verses: readonly KoreanSourceResponseRow[];
  absenceNotes: readonly {
    canonicalReference: KoreanReference;
    kind: "absence_note";
    text: string;
  }[];
}>;

export type KoreanCanonicalResolution = Readonly<{
  resolution: "mapped" | "absent";
  sourceRows: readonly {
    sourceReference: KoreanReference;
    canonicalReferences: readonly KoreanReference[];
    text: string;
  }[];
  absenceNote?: Readonly<{ kind: "absence_note"; text: string }>;
}>;

type KoreanCorpus = {
  index: KoreanCanonicalCrosswalkIndex<SourceVerse>;
  chapters: ReadonlyMap<string, readonly KoreanSourceResponseRow[]>;
  sourceVerseCounts: Readonly<Record<string, number>>;
};

const EXPECTED_CHAPTER_COUNT = 1189;
const EXPECTED_SOURCE_VERSE_COUNT = 31085;
const EXPECTED_MAPPED_REFERENCE_COUNT = 31091;
const KOREAN_REVISION = koreanTranslation.revision;
const booksById = new Map(koreanTranslation.books.map(book => [book.id, book]));
const booksByOsis = new Map(koreanTranslation.books.map(book => [book.folder, book.id]));

function sourceKey(book: string, chapter: number, verse: number): string {
  return `${book}.${chapter}.${verse}`;
}

function chapterKey(book: string, chapter: number): string {
  return `${book}.${chapter}`;
}

function expectedSourceReferences(): Set<string> {
  const canonical = new Set(canonicalOsisReferenceInventory().map(({ book, chapter, verse }) =>
    sourceKey(book, chapter, verse)));
  for (const gap of KOREAN_REFERENCE_GAPS) {
    if (!canonical.delete(gap.sourceRef)) {
      throw new Error(`Korean gap ${gap.sourceRef} is not in the pinned canonical reference inventory.`);
    }
  }
  for (const override of KOREAN_APPROVED_SOURCE_OVERRIDES) {
    const match = /^([^.]+)\.(\d+)\.(\d+)$/.exec(override.sourceRef);
    if (!match) throw new Error(`Invalid approved Korean source reference ${override.sourceRef}.`);
    const osisBook = match[1];
    if (!booksByOsis.has(osisBook)) throw new Error(`Unknown Korean source book ${osisBook}.`);
    if (!canonical.has(override.sourceRef)) canonical.add(override.sourceRef);
  }
  return canonical;
}

function parseVerseRows(value: unknown, book: string, chapter: number): StoredKoreanVerse[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${book} ${chapter}: Korean chapter has no verse rows.`);
  }
  let previousVerse = 0;
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`${book} ${chapter}: Korean verse row ${index + 1} is malformed.`);
    }
    const row = item as Record<string, unknown>;
    if (Object.keys(row).length !== 2 || !Object.prototype.hasOwnProperty.call(row, "verse") ||
        !Object.prototype.hasOwnProperty.call(row, "text") ||
        !Number.isSafeInteger(row.verse) || (row.verse as number) <= previousVerse ||
        typeof row.text !== "string" || row.text.length === 0) {
      throw new Error(`${book} ${chapter}: Korean verse row ${index + 1} is malformed or out of source order.`);
    }
    previousVerse = row.verse as number;
    // Keep the text exactly as stored. In particular, do not trim or normalize it.
    return Object.freeze({ verse: row.verse as number, text: row.text });
  });
}

function validateAndIndex(rows: readonly KoreanStoredChapter[]): KoreanCorpus {
  const expectedReferences = expectedSourceReferences();
  if (expectedReferences.size !== EXPECTED_SOURCE_VERSE_COUNT) {
    throw new Error(`Korean source reference manifest has ${expectedReferences.size} rows.`);
  }
  const expectedChapters = new Set<string>();
  for (const book of koreanTranslation.books) {
    for (let chapter = 1; chapter <= book.chapters; chapter++) {
      expectedChapters.add(chapterKey(book.id, chapter));
    }
  }
  if (koreanTranslation.books.length !== 66 || expectedChapters.size !== EXPECTED_CHAPTER_COUNT) {
    throw new Error("Korean translation metadata does not describe the approved 66-book, 1,189-chapter catalogue.");
  }
  if (rows.length !== EXPECTED_CHAPTER_COUNT) {
    throw new Error(`Provisioned Korean data has ${rows.length} chapters; expected ${EXPECTED_CHAPTER_COUNT}.`);
  }

  const expectedReferencesByChapter = new Map<string, number[]>();
  for (const reference of expectedReferences) {
    const [osisBook, chapterText, verseText] = reference.split(".");
    const book = booksByOsis.get(osisBook);
    if (!book) throw new Error(`Unknown Korean source book ${osisBook}.`);
    const key = chapterKey(book, Number(chapterText));
    const verses = expectedReferencesByChapter.get(key) ?? [];
    verses.push(Number(verseText));
    expectedReferencesByChapter.set(key, verses);
  }
  for (const verses of expectedReferencesByChapter.values()) verses.sort((a, b) => a - b);

  const chapters = new Map<string, { book: string; chapter: number; verses: StoredKoreanVerse[] }>();
  for (const row of rows) {
    const book = booksById.get(row.book);
    if (!book || !Number.isSafeInteger(row.chapter) || row.chapter < 1 || row.chapter > book.chapters) {
      throw new Error("Provisioned Korean data contains an invalid book or chapter reference.");
    }
    const key = chapterKey(row.book, row.chapter);
    if (!expectedChapters.has(key) || chapters.has(key)) {
      throw new Error(`${row.book} ${row.chapter}: unexpected or duplicate Korean chapter record.`);
    }
    const verses = parseVerseRows(row.verses, row.book, row.chapter);
    const expectedChapterRefs = expectedReferencesByChapter.get(key) ?? [];
    if (verses.length !== expectedChapterRefs.length ||
        verses.some((verse, index) => verse.verse !== expectedChapterRefs[index])) {
      throw new Error(`${row.book} ${row.chapter}: Korean source verse references are incomplete or unexpected.`);
    }
    chapters.set(key, { book: row.book, chapter: row.chapter, verses });
  }
  for (const key of expectedChapters) {
    if (!chapters.has(key)) throw new Error(`${key}: provisioned Korean chapter is missing.`);
  }

  const orderedBooks = [...koreanTranslation.books];
  const sourceVerses: SourceVerse[] = orderedBooks.flatMap(book =>
    Array.from({ length: book.chapters }, (_, index) => chapters.get(chapterKey(book.id, index + 1))!)
      .flatMap(chapter => chapter.verses.map(verse => Object.freeze({
        book: chapter.book,
        chapter: chapter.chapter,
        verse: verse.verse,
        text: verse.text,
      }))),
  );
  if (sourceVerses.length !== EXPECTED_SOURCE_VERSE_COUNT) {
    throw new Error(`Provisioned Korean data has ${sourceVerses.length} source rows; expected ${EXPECTED_SOURCE_VERSE_COUNT}.`);
  }
  const actualReferences = new Set(sourceVerses.map(row => sourceKey(row.book, row.chapter, row.verse)));
  const expectedInternalReferences = new Set([...expectedReferences].map(reference => {
    const [osisBook, chapter, verse] = reference.split(".");
    const book = booksByOsis.get(osisBook);
    if (!book) throw new Error(`Unknown Korean source book ${osisBook}.`);
    return sourceKey(book, Number(chapter), Number(verse));
  }));
  if (actualReferences.size !== expectedInternalReferences.size ||
      [...expectedInternalReferences].some(reference => !actualReferences.has(reference))) {
    throw new Error("Provisioned Korean source references do not match the complete pinned inventory.");
  }

  const index = createKoreanCanonicalCrosswalkIndex(sourceVerses);
  if (index.sourceVerseCount !== EXPECTED_SOURCE_VERSE_COUNT ||
      index.mappedCanonicalReferenceCount !== EXPECTED_MAPPED_REFERENCE_COUNT) {
    throw new Error("Provisioned Korean crosswalk totals do not match the approved source inventory.");
  }
  const mutableIndexedChapters = new Map<string, KoreanSourceResponseRow[]>();
  const sourceVerseCounts: Record<string, number> = Object.fromEntries(koreanTranslation.books.map(book => [book.id, 0]));
  for (const row of index.sourceRows) {
    const key = chapterKey(row.sourceRef.book, row.sourceRef.chapter);
    const rowsInChapter = mutableIndexedChapters.get(key) ?? [];
    rowsInChapter.push(Object.freeze({
      verse: row.source.verse,
      text: row.source.text,
      sourceReference: row.sourceRef,
      canonicalReferences: row.canonicalRefs,
    }));
    mutableIndexedChapters.set(key, rowsInChapter);
    sourceVerseCounts[row.sourceRef.book] += 1;
  }
  const indexedChapters = new Map(
    [...mutableIndexedChapters].map(([key, chapterRows]) => [key, Object.freeze(chapterRows)] as const),
  );

  return {
    index,
    chapters: indexedChapters,
    sourceVerseCounts: Object.freeze(sourceVerseCounts),
  };
}

export function createKoreanBibleService(repository: Repository = koreanBibleRepository) {
  let corpusPromise: Promise<KoreanCorpus> | undefined;

  function corpus(): Promise<KoreanCorpus> {
    if (!corpusPromise) {
      corpusPromise = repository.findAll()
        .then(validateAndIndex)
        .catch(() => {
          corpusPromise = undefined;
          throw new ScriptureError(503, "Provisioned Korean scripture is unavailable or invalid.");
        });
    }
    return corpusPromise;
  }

  async function chapter(bookId: string, chapterNumber: number): Promise<KoreanChapterResponse> {
    const book = booksById.get(bookId);
    if (!book || !Number.isSafeInteger(chapterNumber) || chapterNumber < 1 || chapterNumber > book.chapters) {
      throw new ScriptureError(404, "Book or chapter not found.");
    }
    const data = await corpus();
    const verses = data.chapters.get(chapterKey(bookId, chapterNumber));
    if (!verses) throw new ScriptureError(503, "Provisioned Korean chapter is unavailable.");
    const absenceNotes = data.index.sourceReferenceGaps
      .filter(gap => gap.disposition === "intentionally_absent" &&
        gap.sourceRef.book === bookId && gap.sourceRef.chapter === chapterNumber)
      .map(gap => data.index.absenceNote(gap.sourceRef))
      .filter((note): note is NonNullable<typeof note> => note !== undefined)
      .map(note => Object.freeze({
        canonicalReference: note.canonicalRef,
        kind: note.kind,
        text: note.text,
      }));
    return Object.freeze({
      referenceSystem: "source" as const,
      sourceRevision: KOREAN_REVISION!,
      verses,
      absenceNotes: Object.freeze(absenceNotes),
    });
  }

  async function readChapter(ref: { version: string; book: string; chapter: number }): Promise<Verse[]> {
    if (ref.version !== koreanTranslation.id) throw new ScriptureError(404, "Version not found.");
    const result = await chapter(ref.book, ref.chapter);
    return result.verses.map(({ verse, text }) => ({ verse, text }));
  }

  async function canonicalReference(reference: KoreanReference): Promise<KoreanCanonicalResolution> {
    const book = booksById.get(reference.book);
    const verseLimit = book && canonicalOsisVerseLimit(book.folder, reference.chapter);
    if (!book || !verseLimit || !Number.isSafeInteger(reference.verse) || reference.verse < 1 || reference.verse > verseLimit) {
      throw new ScriptureError(404, "Canonical reference not found.");
    }
    const data = await corpus();
    const rows = data.index.canonicalToSources(reference);
    if (rows.length > 0) {
      return Object.freeze({
        resolution: "mapped" as const,
        sourceRows: Object.freeze(rows.map(row => Object.freeze({
          sourceReference: row.sourceRef,
          canonicalReferences: row.canonicalRefs,
          text: row.source.text,
        }))),
      });
    }
    if (!data.index.canonicalAbsence(reference)) {
      throw new ScriptureError(503, "Korean canonical crosswalk is incomplete.");
    }
    const note = data.index.absenceNote(reference);
    return Object.freeze({
      resolution: "absent" as const,
      sourceRows: Object.freeze([]),
      ...(note ? { absenceNote: Object.freeze({ kind: note.kind, text: note.text }) } : {}),
    });
  }

  async function sourceVerseCounts(): Promise<Readonly<Record<string, number>>> {
    return (await corpus()).sourceVerseCounts;
  }

  return { chapter, readChapter, canonicalReference, sourceVerseCounts };
}

export const koreanBibleService = createKoreanBibleService();
