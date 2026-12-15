import { XMLParser, XMLValidator } from "fast-xml-parser";
import { canonicalBooks } from "../../models/canon";
import { CANONICAL_CHAPTER_VERSE_COUNTS } from "../../models/canonical-reference-inventory";

export type OsisBook = { osis: string; id: string; name: string };

/** Explicit OSIS book identifiers, canonical BibleNPrayer ids, and Korean display names. */
export const OSIS_BOOKS: OsisBook[] = [
  { osis: "Gen", id: "genesis", name: "창세기" },
  { osis: "Exod", id: "exodus", name: "출애굽기" },
  { osis: "Lev", id: "leviticus", name: "레위기" },
  { osis: "Num", id: "numbers", name: "민수기" },
  { osis: "Deut", id: "deuteronomy", name: "신명기" },
  { osis: "Josh", id: "joshua", name: "여호수아" },
  { osis: "Judg", id: "judges", name: "사사기" },
  { osis: "Ruth", id: "ruth", name: "룻기" },
  { osis: "1Sam", id: "1samuel", name: "사무엘상" },
  { osis: "2Sam", id: "2samuel", name: "사무엘하" },
  { osis: "1Kgs", id: "1kings", name: "열왕기상" },
  { osis: "2Kgs", id: "2kings", name: "열왕기하" },
  { osis: "1Chr", id: "1chronicles", name: "역대상" },
  { osis: "2Chr", id: "2chronicles", name: "역대하" },
  { osis: "Ezra", id: "ezra", name: "에스라" },
  { osis: "Neh", id: "nehemiah", name: "느헤미야" },
  { osis: "Esth", id: "esther", name: "에스더" },
  { osis: "Job", id: "job", name: "욥기" },
  { osis: "Ps", id: "psalms", name: "시편" },
  { osis: "Prov", id: "proverbs", name: "잠언" },
  { osis: "Eccl", id: "ecclesiastes", name: "전도서" },
  { osis: "Song", id: "songofsolomon", name: "아가" },
  { osis: "Isa", id: "isaiah", name: "이사야" },
  { osis: "Jer", id: "jeremiah", name: "예레미야" },
  { osis: "Lam", id: "lamentations", name: "예레미야애가" },
  { osis: "Ezek", id: "ezekiel", name: "에스겔" },
  { osis: "Dan", id: "daniel", name: "다니엘" },
  { osis: "Hos", id: "hosea", name: "호세아" },
  { osis: "Joel", id: "joel", name: "요엘" },
  { osis: "Amos", id: "amos", name: "아모스" },
  { osis: "Obad", id: "obadiah", name: "오바댜" },
  { osis: "Jonah", id: "jonah", name: "요나" },
  { osis: "Mic", id: "micah", name: "미가" },
  { osis: "Nah", id: "nahum", name: "나훔" },
  { osis: "Hab", id: "habakkuk", name: "하박국" },
  { osis: "Zeph", id: "zephaniah", name: "스바냐" },
  { osis: "Hag", id: "haggai", name: "학개" },
  { osis: "Zech", id: "zechariah", name: "스가랴" },
  { osis: "Mal", id: "malachi", name: "말라기" },
  { osis: "Matt", id: "matthew", name: "마태복음" },
  { osis: "Mark", id: "mark", name: "마가복음" },
  { osis: "Luke", id: "luke", name: "누가복음" },
  { osis: "John", id: "john", name: "요한복음" },
  { osis: "Acts", id: "acts", name: "사도행전" },
  { osis: "Rom", id: "romans", name: "로마서" },
  { osis: "1Cor", id: "1corinthians", name: "고린도전서" },
  { osis: "2Cor", id: "2corinthians", name: "고린도후서" },
  { osis: "Gal", id: "galatians", name: "갈라디아서" },
  { osis: "Eph", id: "ephesians", name: "에베소서" },
  { osis: "Phil", id: "philippians", name: "빌립보서" },
  { osis: "Col", id: "colossians", name: "골로새서" },
  { osis: "1Thess", id: "1thessalonians", name: "데살로니가전서" },
  { osis: "2Thess", id: "2thessalonians", name: "데살로니가후서" },
  { osis: "1Tim", id: "1timothy", name: "디모데전서" },
  { osis: "2Tim", id: "2timothy", name: "디모데후서" },
  { osis: "Titus", id: "titus", name: "디도서" },
  { osis: "Phlm", id: "philemon", name: "빌레몬서" },
  { osis: "Heb", id: "hebrews", name: "히브리서" },
  { osis: "Jas", id: "james", name: "야고보서" },
  { osis: "1Pet", id: "1peter", name: "베드로전서" },
  { osis: "2Pet", id: "2peter", name: "베드로후서" },
  { osis: "1John", id: "1john", name: "요한일서" },
  { osis: "2John", id: "2john", name: "요한이서" },
  { osis: "3John", id: "3john", name: "요한삼서" },
  { osis: "Jude", id: "jude", name: "유다서" },
  { osis: "Rev", id: "revelation", name: "요한계시록" },
];

export type OsisVerse = { book: string; chapter: number; verse: number; text: string };

type XmlNode = Record<string, unknown>;
type OrderedXml = XmlNode[];

export class OsisParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OsisParseError";
  }
}

const bookByOsis = new Map(OSIS_BOOKS.map(book => [book.osis, book]));
const bookById = new Map(canonicalBooks.map(book => [book.id, book]));

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  preserveOrder: true,
  parseTagValue: false,
  trimValues: false,
  processEntities: true,
});

function childrenText(children: OrderedXml, reference: string): string {
  let text = "";
  for (const child of children) {
    for (const [name, value] of Object.entries(child)) {
      if (name === ":@") continue;
      if (name !== "#text") throw new OsisParseError(`${reference}: nested XML markup is not supported`);
      if (typeof value !== "string") throw new OsisParseError(`${reference}: invalid XML text node`);
      text += value;
    }
  }
  return text;
}

function parseVerse(node: XmlNode, children: OrderedXml): OsisVerse {
  const reference = (node[":@"] as Record<string, unknown> | undefined)?.["@_osisID"];
  if (typeof reference !== "string") throw new OsisParseError("Verse is missing its osisID attribute");
  const match = /^([^.]+)\.([1-9]\d*)\.([1-9]\d*)$/.exec(reference);
  if (!match) throw new OsisParseError(`${reference}: invalid OSIS verse reference`);
  const book = bookByOsis.get(match[1]);
  if (!book) throw new OsisParseError(`${reference}: unknown OSIS book code ${match[1]}`);
  const chapter = Number(match[2]);
  const verse = Number(match[3]);
  const text = childrenText(children, `${book.id} ${chapter}:${verse}`);
  if (text.trim() === "") throw new OsisParseError(`${book.id} ${chapter}:${verse}: empty verse text`);
  return { book: book.id, chapter, verse, text };
}

/** Parses simple OSIS verse elements without trimming or sorting verse text. */
export function parseOsis(xml: string): OsisVerse[] {
  if (typeof xml !== "string" || xml.trim() === "") throw new OsisParseError("OSIS XML is empty");
  // Never allow custom or external entity declarations into the parser.
  if (/<!ENTITY\b/i.test(xml)) throw new OsisParseError("OSIS XML entity declarations are not supported");
  const validation = XMLValidator.validate(xml);
  if (validation !== true) {
    const error = validation.err;
    throw new OsisParseError(`Invalid XML at line ${error.line}, column ${error.col}: ${error.msg}`);
  }

  const document = parser.parse(xml) as OrderedXml;
  const verses: OsisVerse[] = [];
  const seen = new Set<string>();

  const visit = (nodes: OrderedXml) => {
    for (const node of nodes) {
      for (const [tag, value] of Object.entries(node)) {
        if (tag === ":@" || tag.startsWith("?")) continue;
        if (!Array.isArray(value)) continue;
        const name = tag.includes(":") ? tag.slice(tag.lastIndexOf(":") + 1) : tag;
        if (name === "verse") {
          const verse = parseVerse(node, value as OrderedXml);
          const reference = `${verse.book} ${verse.chapter}:${verse.verse}`;
          if (seen.has(reference)) throw new OsisParseError(`${reference}: duplicate verse reference`);
          seen.add(reference);
          verses.push(verse);
        } else {
          visit(value as OrderedXml);
        }
      }
    }
  };

  visit(document);
  return verses;
}

export type KoreanGap = { book: string; chapter: number; verse: number; reference: string };

/** Confirmed raw source omissions; these references remain absent and no verse text is supplied. */
export const KOREAN_SOURCE_GAPS: KoreanGap[] = [
  ["isaiah", 30, 2], ["isaiah", 48, 2], ["jeremiah", 21, 2], ["ezekiel", 24, 5],
  ["matthew", 18, 11], ["mark", 9, 44], ["mark", 9, 46], ["mark", 11, 26], ["mark", 15, 28],
  ["luke", 17, 36], ["luke", 23, 17], ["acts", 8, 37], ["acts", 15, 26], ["acts", 15, 34],
  ["acts", 28, 29], ["romans", 9, 2], ["romans", 16, 24], ["2corinthians", 13, 14],
].map(([book, chapter, verse]) => {
  const bookId = String(book);
  const chapterNumber = Number(chapter);
  const verseNumber = Number(verse);
  const name = bookById.get(bookId)!.name;
  return { book: bookId, chapter: chapterNumber, verse: verseNumber, reference: `${name} ${chapterNumber}:${verseNumber}` };
});

/** Confirmed source-only reference; its text is preserved as supplied and not crosswalked here. */
export const KOREAN_SOURCE_EXTRAS: KoreanGap[] = [["3john", 1, 15]].map(([book, chapter, verse]) => {
  const bookId = String(book);
  const chapterNumber = Number(chapter);
  const verseNumber = Number(verse);
  const name = bookById.get(bookId)!.name;
  return { book: bookId, chapter: chapterNumber, verse: verseNumber, reference: `${name} ${chapterNumber}:${verseNumber}` };
});

export type CanonicalOsisReference = { book: string; chapter: number; verse: number };

/**
 * Builds every canonical reference from reviewed per-chapter KJV counts. Fail closed if the
 * manifest no longer matches the canonical catalogue or OSIS book mapping.
 */
export function canonicalOsisReferences(): CanonicalOsisReference[] {
  if (OSIS_BOOKS.length !== canonicalBooks.length) {
    throw new Error(`OSIS book mapping has ${OSIS_BOOKS.length} books, expected ${canonicalBooks.length}`);
  }
  const osisByBookId = new Map(OSIS_BOOKS.map(book => [book.id, book.osis]));
  const references: CanonicalOsisReference[] = [];

  for (const book of canonicalBooks) {
    const osis = osisByBookId.get(book.id);
    if (!osis) throw new Error(`${book.name}: missing OSIS book mapping`);
    const chapterCounts = CANONICAL_CHAPTER_VERSE_COUNTS[osis];
    if (!chapterCounts) throw new Error(`${book.name}: missing canonical chapter reference counts`);
    if (chapterCounts.length !== book.chapters) {
      throw new Error(`${book.name}: reference manifest has ${chapterCounts.length} chapters, expected ${book.chapters}`);
    }

    let bookVerseCount = 0;
    chapterCounts.forEach((lastVerse, chapterIndex) => {
      if (!Number.isInteger(lastVerse) || lastVerse < 1) {
        throw new Error(`${book.name} ${chapterIndex + 1}: invalid canonical verse count ${lastVerse}`);
      }
      bookVerseCount += lastVerse;
      for (let verse = 1; verse <= lastVerse; verse++) {
        references.push({ book: book.id, chapter: chapterIndex + 1, verse });
      }
    });
    if (bookVerseCount !== book.verses) {
      throw new Error(`${book.name}: reference manifest has ${bookVerseCount} verses, expected ${book.verses}`);
    }
  }

  const expectedOsisBooks = new Set(OSIS_BOOKS.map(book => book.osis));
  const unexpectedManifestBooks = Object.keys(CANONICAL_CHAPTER_VERSE_COUNTS)
    .filter(osis => !expectedOsisBooks.has(osis));
  if (unexpectedManifestBooks.length > 0) {
    throw new Error(`Reference manifest contains unknown OSIS books: ${unexpectedManifestBooks.join(", ")}`);
  }
  if (references.length !== 31102) {
    throw new Error(`Reference manifest has ${references.length} canonical references, expected 31102`);
  }
  return references;
}

export type KoreanAdmissionReport = {
  problems: string[];
  gaps: string[];
  extras: string[];
  books: number;
  chapters: number;
  verses: number;
};

/** Checks the entire source reference set against the pinned canonical inventory and KRV differences. */
export function validateKoreanCorpus(verses: OsisVerse[]): KoreanAdmissionReport {
  const problems: string[] = [];
  const chaptersByBook = new Map<string, Map<number, Set<number>>>();
  const seen = new Set<string>();
  let canonicalReferences: CanonicalOsisReference[] = [];
  try {
    canonicalReferences = canonicalOsisReferences();
  } catch (error) {
    problems.push(`canonical reference inventory is invalid: ${(error as Error).message}`);
  }
  const canonicalReferenceSet = new Set(
    canonicalReferences.map(row => `${row.book} ${row.chapter}:${row.verse}`),
  );
  const actualReferenceSet = new Set<string>();
  for (const row of verses) {
    const book = bookById.get(row.book);
    if (!book) {
      problems.push(`${row.book} ${row.chapter}:${row.verse}: non-canonical book`);
      continue;
    }
    if (!Number.isInteger(row.chapter) || row.chapter < 1 || row.chapter > book.chapters) {
      problems.push(`${row.book} ${row.chapter}:${row.verse}: invalid chapter`);
      continue;
    }
    if (!Number.isInteger(row.verse) || row.verse < 1) {
      problems.push(`${row.book} ${row.chapter}:${row.verse}: invalid verse number`);
      continue;
    }
    const ref = `${row.book} ${row.chapter}:${row.verse}`;
    if (seen.has(ref)) problems.push(`${ref}: duplicate verse reference`);
    seen.add(ref);
    actualReferenceSet.add(ref);
    if (row.text.trim() === "") problems.push(`${ref}: empty verse text`);
    if (row.text.includes("\uFFFD")) problems.push(`${ref}: contains Unicode replacement character U+FFFD`);
    if (!chaptersByBook.has(row.book)) chaptersByBook.set(row.book, new Map());
    const chapters = chaptersByBook.get(row.book)!;
    if (!chapters.has(row.chapter)) chapters.set(row.chapter, new Set());
    chapters.get(row.chapter)!.add(row.verse);
  }

  const chapterCount = [...chaptersByBook.values()].reduce((sum, chapters) => sum + chapters.size, 0);
  if (chaptersByBook.size !== 66) problems.push(`found ${chaptersByBook.size} books, expected 66`);
  if (chapterCount !== 1189) problems.push(`found ${chapterCount} chapters, expected 1189`);
  if (verses.length !== 31085) problems.push(`found ${verses.length} verses, expected 31085`);

  for (const canonical of canonicalBooks) {
    const actual = chaptersByBook.get(canonical.id);
    if (!actual) {
      problems.push(`${canonical.name}: missing book`);
      continue;
    }
    if (actual.size !== canonical.chapters) {
      problems.push(`${canonical.name}: found ${actual.size} chapters, expected ${canonical.chapters}`);
    }
    for (let chapter = 1; chapter <= canonical.chapters; chapter++) {
      if (!actual.has(chapter)) problems.push(`${canonical.name} ${chapter}: missing chapter`);
    }
  }

  const gaps: string[] = [];
  const expectedGaps = new Set(KOREAN_SOURCE_GAPS.map(gap => `${gap.book} ${gap.chapter}:${gap.verse}`));
  for (const reference of canonicalReferences) {
    const ref = `${reference.book} ${reference.chapter}:${reference.verse}`;
    if (actualReferenceSet.has(ref)) continue;
    const bookName = bookById.get(reference.book)!.name;
    const formatted = `${bookName} ${reference.chapter}:${reference.verse}`;
    gaps.push(formatted);
    if (!expectedGaps.has(ref)) problems.push(`${formatted}: unexpected missing canonical reference`);
  }

  const expectedExtras = new Set(KOREAN_SOURCE_EXTRAS.map(extra => `${extra.book} ${extra.chapter}:${extra.verse}`));
  const extras: string[] = [];
  const canonicalOrder = new Map(canonicalBooks.map((book, index) => [book.id, index]));
  const sourceOnlyReferences = [...actualReferenceSet]
    .filter(reference => !canonicalReferenceSet.has(reference))
    .sort((left, right) => {
      const leftMatch = /^(.+) (\d+):(\d+)$/.exec(left)!;
      const rightMatch = /^(.+) (\d+):(\d+)$/.exec(right)!;
      return (canonicalOrder.get(leftMatch[1])! - canonicalOrder.get(rightMatch[1])!) ||
        (Number(leftMatch[2]) - Number(rightMatch[2])) ||
        (Number(leftMatch[3]) - Number(rightMatch[3]));
    });
  for (const ref of sourceOnlyReferences) {
    const match = /^(.+) (\d+):(\d+)$/.exec(ref)!;
    const bookName = bookById.get(match[1])!.name;
    const formatted = `${bookName} ${match[2]}:${match[3]}`;
    extras.push(formatted);
    if (!expectedExtras.has(ref)) problems.push(`${formatted}: unexpected extra source reference`);
  }

  for (const gap of KOREAN_SOURCE_GAPS) {
    if (actualReferenceSet.has(`${gap.book} ${gap.chapter}:${gap.verse}`)) {
      problems.push(`${gap.reference}: expected source omission was not found`);
    }
  }
  for (const extra of KOREAN_SOURCE_EXTRAS) {
    if (!actualReferenceSet.has(`${extra.book} ${extra.chapter}:${extra.verse}`)) {
      problems.push(`${extra.reference}: expected source-only reference was not found`);
    }
  }

  return { problems, gaps, extras, books: chaptersByBook.size, chapters: chapterCount, verses: verses.length };
}

/** Builds canonical catalogue rows from the explicit OSIS mapping and parsed source. */
export function koreanBookRows(verses: OsisVerse[]) {
  return canonicalBooks.map(book => {
    const osis = OSIS_BOOKS.find(item => item.id === book.id)!;
    const chapters = new Set(verses.filter(verse => verse.book === book.id).map(verse => verse.chapter)).size;
    return [book.id, osis.osis, osis.name, chapters] as [string, string, string, number];
  });
}

export type KoreanChapter = { book: string; chapter: number; verses: { verse: number; text: string }[] };

/** Groups source rows into database chapter records without renumbering or filling verse gaps. */
export function koreanChapters(verses: OsisVerse[]): KoreanChapter[] {
  const chapters = new Map<string, KoreanChapter>();
  for (const row of verses) {
    const key = `${row.book}/${row.chapter}`;
    let chapter = chapters.get(key);
    if (!chapter) {
      chapter = { book: row.book, chapter: row.chapter, verses: [] };
      chapters.set(key, chapter);
    }
    chapter.verses.push({ verse: row.verse, text: row.text });
  }
  return [...chapters.values()];
}
