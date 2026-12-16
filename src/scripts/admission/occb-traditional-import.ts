import { createHash } from "crypto";
import { unzipSync } from "fflate";
import { canonicalBooks } from "../../models/canon";
import { CANONICAL_CHAPTER_VERSE_COUNTS } from "../../models/canonical-reference-inventory";
import { OSIS_BOOKS } from "./osis";

export const OCCBT_ARCHIVE_URL = "https://ebible.org/Scriptures/cmncbt_usfm.zip";
export const OCCBT_ARCHIVE_SIZE = 1_425_512;
export const OCCBT_ARCHIVE_SHA256 = "ff572d70f636f61d3556aa089d7a19135935c0abfe4118a995018e7a8b56b719";
export const OCCBT_EBIBLE_ID = "cmncbt";
export const OCCBT_EXPECTED_SOURCE_ROWS = 30_961;
export const OCCBT_EXPECTED_RANGE_ROWS = 134;
export const OCCBT_EXPECTED_EXPANDED_LABELS = 31_104;

export const OCCBT_METADATA = Object.freeze({
  eBibleId: OCCBT_EBIBLE_ID,
  name: "Biblica® Open Chinese Contemporary Bible™ (Traditional Script)",
  language: "cmn",
  script: "Hant",
  sourceUrl: OCCBT_ARCHIVE_URL,
  archiveSize: OCCBT_ARCHIVE_SIZE,
  archiveSha256: OCCBT_ARCHIVE_SHA256,
  copyright: "Copyright © 1979, 2005, 2007, 2012, 2023 by Biblica, Inc.",
  license: "Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  requiredAttribution:
    "Biblica® Open Chinese Contemporary Bible™ (Traditional Script). Copyright © 1979, 2005, 2007, 2012, 2023 by Biblica, Inc. The original work by Biblica, Inc. is available for free at www.biblica.com and open.bible.",
  trademarkNotice: "Use of the Biblica® trademark requires written permission from Biblica, Inc.",
});

export type OccbtSourceReference = Readonly<{
  key: string;
  bookCode: string;
  book: string;
  chapter: number;
  label: string;
}>;

export type OccbtRawSourceRow = Readonly<{
  sourceRowId: string;
  sourceReference: OccbtSourceReference;
  sourceOrder: number;
  text: string;
  rawUsfm: string;
  isRange: boolean;
}>;

export type VerifiedOccbtTraditionalCorpus = Readonly<{
  metadata: typeof OCCBT_METADATA;
  revision: typeof OCCBT_ARCHIVE_SHA256;
  sha256: typeof OCCBT_ARCHIVE_SHA256;
  sourceRows: readonly OccbtRawSourceRow[];
  report: Readonly<{
    books: number;
    chapters: number;
    sourceRows: number;
    rangeRows: number;
    expandedSourceLabels: number;
  }>;
}>;

export type ExtractedZipEntry = Readonly<{ path: string; bytes: Uint8Array }>;

const verifiedCorpora = new WeakSet<object>();
const usfmToOsis = new Map<string, string>([
  ["GEN", "Gen"], ["EXO", "Exod"], ["LEV", "Lev"], ["NUM", "Num"], ["DEU", "Deut"],
  ["JOS", "Josh"], ["JDG", "Judg"], ["RUT", "Ruth"], ["1SA", "1Sam"], ["2SA", "2Sam"],
  ["1KI", "1Kgs"], ["2KI", "2Kgs"], ["1CH", "1Chr"], ["2CH", "2Chr"], ["EZR", "Ezra"],
  ["NEH", "Neh"], ["EST", "Esth"], ["JOB", "Job"], ["PSA", "Ps"], ["PRO", "Prov"],
  ["ECC", "Eccl"], ["SNG", "Song"], ["ISA", "Isa"], ["JER", "Jer"], ["LAM", "Lam"],
  ["EZK", "Ezek"], ["DAN", "Dan"], ["HOS", "Hos"], ["JOL", "Joel"], ["AMO", "Amos"],
  ["OBA", "Obad"], ["JON", "Jonah"], ["MIC", "Mic"], ["NAM", "Nah"], ["HAB", "Hab"],
  ["ZEP", "Zeph"], ["HAG", "Hag"], ["ZEC", "Zech"], ["MAL", "Mal"], ["MAT", "Matt"],
  ["MRK", "Mark"], ["LUK", "Luke"], ["JHN", "John"], ["ACT", "Acts"], ["ROM", "Rom"],
  ["1CO", "1Cor"], ["2CO", "2Cor"], ["GAL", "Gal"], ["EPH", "Eph"], ["PHP", "Phil"],
  ["COL", "Col"], ["1TH", "1Thess"], ["2TH", "2Thess"], ["1TI", "1Tim"], ["2TI", "2Tim"],
  ["TIT", "Titus"], ["PHM", "Phlm"], ["HEB", "Heb"], ["JAS", "Jas"], ["1PE", "1Pet"],
  ["2PE", "2Pet"], ["1JN", "1John"], ["2JN", "2John"], ["3JN", "3John"], ["JUD", "Jude"],
  ["REV", "Rev"],
]);
const osisBookByCode = new Map(OSIS_BOOKS.map(book => [book.osis, book]));
const canonicalBookById = new Map(canonicalBooks.map(book => [book.id, book]));
const approvedNonUsfmFiles = new Set(["copr.htm", "keys.asc", "signature.txt.asc", "haiola.css"]);

/** Verify the immutable archive identity before any ZIP or Scripture parsing occurs. */
export function verifyOccbtTraditionalArchive(source: Uint8Array): { size: number; sha256: string } {
  if (source.byteLength !== OCCBT_ARCHIVE_SIZE) {
    throw new Error(`OCCB Traditional archive size mismatch: expected ${OCCBT_ARCHIVE_SIZE} bytes.`);
  }
  const sha256 = createHash("sha256").update(source).digest("hex");
  if (sha256 !== OCCBT_ARCHIVE_SHA256) {
    throw new Error("OCCB Traditional archive SHA-256 mismatch.");
  }
  return { size: source.byteLength, sha256 };
}

/** Raw ZIP extraction helper, kept separate so malformed container handling is directly testable. */
export function extractUsfmZipEntries(source: Uint8Array): ExtractedZipEntry[] {
  try {
    const files = unzipSync(source);
    return Object.entries(files).map(([path, bytes]) => ({ path, bytes }));
  } catch {
    throw new Error("OCCB Traditional archive is a malformed or invalid ZIP file.");
  }
}

/** Decodes source file bytes strictly and retains a leading BOM as source data if present. */
export function decodeUsfmUtf8(source: Uint8Array, path: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(source);
  } catch {
    throw new Error(`${path}: source file is not valid UTF-8.`);
  }
}

function decodeUsfmLabel(label: string, reference: string): { first: number; last: number; isRange: boolean } {
  const range = /^(\d+)-(\d+)$/.exec(label);
  const single = /^(\d+)$/.exec(label);
  if (!range && !single) throw new Error(`${reference}: unsupported USFM verse label ${label}.`);
  const first = Number((range ?? single)![1]);
  const last = Number(range?.[2] ?? first);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first) {
    throw new Error(`${reference}: invalid USFM verse label ${label}.`);
  }
  return { first, last, isRange: Boolean(range) };
}

function parseUsfmBookFile(path: string, source: string, sourceOrder: number): {
  book: string;
  chapters: number;
  rows: OccbtRawSourceRow[];
  ranges: number;
  expandedLabels: number;
} {
  const fileMatch = /^\d{2}-([A-Z0-9]{3})cmncbt\.usfm$/.exec(path);
  if (!fileMatch) throw new Error(`${path}: unexpected USFM archive path.`);
  const bookCode = fileMatch[1];
  const osis = usfmToOsis.get(bookCode);
  const osisBook = osis ? osisBookByCode.get(osis) : undefined;
  const canonicalBook = osisBook ? canonicalBookById.get(osisBook.id) : undefined;
  if (!canonicalBook) throw new Error(`${path}: unsupported USFM book code ${bookCode}.`);

  const ids = [...source.matchAll(/^\\id[ \t]+([A-Z0-9]{3})(?=[ \t]|$)/gm)];
  if (ids.length !== 1 || ids[0][1] !== bookCode) {
    throw new Error(`${path}: USFM \\id does not match the archive filename.`);
  }

  const tokens = [...source.matchAll(/^\\(c|v)[ \t]+([^\s]+)/gm)];
  let chapter = 0;
  let chapters = 0;
  let ranges = 0;
  let expandedLabels = 0;
  const rows: OccbtRawSourceRow[] = [];
  const seenReferences = new Set<string>();
  for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex++) {
    const token = tokens[tokenIndex];
    if (token[1] === "c") {
      const nextChapter = Number(token[2]);
      if (!Number.isSafeInteger(nextChapter) || nextChapter < 1) throw new Error(`${path}: invalid chapter ${token[2]}.`);
      if (chapter !== 0 && nextChapter !== chapter + 1) {
        throw new Error(`${canonicalBook.name}: chapter order jumps from ${chapter} to ${nextChapter}.`);
      }
      chapter = nextChapter;
      chapters++;
    } else if (token[1] === "v") {
      if (chapter === 0) throw new Error(`${path}: verse appears before the first chapter marker.`);
      const label = token[2];
      const sourceKey = `${bookCode}.${chapter}.${label}`;
      const labelInfo = decodeUsfmLabel(label, sourceKey);
      if (seenReferences.has(sourceKey)) throw new Error(`${sourceKey}: duplicate source reference.`);
      seenReferences.add(sourceKey);

      const rowStart = token.index!;
      const textStart = rowStart + token[0].length;
      const end = tokens[tokenIndex + 1]?.index ?? source.length;
      const text = source.slice(textStart, end);
      if (text.replace(/\\[A-Za-z][A-Za-z0-9]*\*?/g, "").replace(/\s/g, "") === "") {
        throw new Error(`${sourceKey}: empty verse row.`);
      }
      if (text.includes("\uFFFD")) throw new Error(`${sourceKey}: contains Unicode replacement character U+FFFD.`);

      sourceOrder++;
      rows.push(Object.freeze({
        sourceRowId: `${OCCBT_EBIBLE_ID}:${sourceOrder}`,
        sourceReference: Object.freeze({
          key: sourceKey,
          bookCode,
          book: canonicalBook.id,
          chapter,
          label,
        }),
        sourceOrder,
        text,
        rawUsfm: source.slice(rowStart, end),
        isRange: labelInfo.isRange,
      }));
      if (labelInfo.isRange) ranges++;
      expandedLabels += labelInfo.last - labelInfo.first + 1;
    }
  }

  if (chapters !== canonicalBook.chapters) {
    throw new Error(`${canonicalBook.name}: found ${chapters} chapters, expected ${canonicalBook.chapters}.`);
  }
  const chapterNumbers = tokens.filter(token => token[1] === "c").map(token => Number(token[2]));
  if (chapterNumbers.some((number, index) => number !== index + 1)) {
    throw new Error(`${canonicalBook.name}: chapter markers are not in native numeric order.`);
  }

  return { book: canonicalBook.id, chapters, rows, ranges, expandedLabels };
}

function assertExpectedArchiveEntries(entries: readonly ExtractedZipEntry[]): void {
  const scriptureFiles = entries.filter(entry => entry.path.endsWith(".usfm"));
  const otherFiles = entries.filter(entry => !entry.path.endsWith(".usfm"));
  if (scriptureFiles.length !== 66 || otherFiles.length !== approvedNonUsfmFiles.size || entries.length !== 70) {
    throw new Error(`OCCB Traditional ZIP has ${scriptureFiles.length} USFM and ${otherFiles.length} support entries; expected 66 and 4.`);
  }
  const otherNames = new Set(otherFiles.map(entry => entry.path));
  if ([...approvedNonUsfmFiles].some(path => !otherNames.has(path)) || otherNames.size !== otherFiles.length) {
    throw new Error("OCCB Traditional ZIP contains missing or unexpected support files.");
  }
}

/** Verifies, decodes, and structurally admits only the exact pinned Traditional archive. */
export function parseVerifiedOccbTraditionalArchive(source: Uint8Array): VerifiedOccbtTraditionalCorpus {
  const verified = verifyOccbtTraditionalArchive(source);
  const entries = extractUsfmZipEntries(source);
  assertExpectedArchiveEntries(entries);
  const usfmEntries = entries.filter(entry => entry.path.endsWith(".usfm"));
  const allRows: OccbtRawSourceRow[] = [];
  const seenBooks = new Set<string>();
  let chapters = 0;
  let rangeRows = 0;
  let expandedSourceLabels = 0;

  for (const entry of usfmEntries) {
    const code = /^\d{2}-([A-Z0-9]{3})cmncbt\.usfm$/.exec(entry.path)?.[1];
    const osis = code ? usfmToOsis.get(code) : undefined;
    const book = osis ? osisBookByCode.get(osis)?.id : undefined;
    if (book === undefined) throw new Error(`${entry.path}: unexpected or unknown book file.`);
    if (seenBooks.has(book)) throw new Error(`${book}: duplicate USFM book file.`);
    seenBooks.add(book);

    const file = decodeUsfmUtf8(entry.bytes, entry.path);
    const parsed = parseUsfmBookFile(entry.path, file, allRows.length);
    if (parsed.book !== book) throw new Error(`${entry.path}: parsed book does not match its file identity.`);
    allRows.push(...parsed.rows);
    chapters += parsed.chapters;
    rangeRows += parsed.ranges;
    expandedSourceLabels += parsed.expandedLabels;
  }

  if (seenBooks.size !== canonicalBooks.length) throw new Error(`Found ${seenBooks.size} books, expected ${canonicalBooks.length}.`);
  if (chapters !== 1189) throw new Error(`Found ${chapters} chapters, expected 1189.`);
  if (allRows.length !== OCCBT_EXPECTED_SOURCE_ROWS) {
    throw new Error(`Found ${allRows.length} source rows, expected ${OCCBT_EXPECTED_SOURCE_ROWS}.`);
  }
  if (rangeRows !== OCCBT_EXPECTED_RANGE_ROWS) {
    throw new Error(`Found ${rangeRows} range rows, expected ${OCCBT_EXPECTED_RANGE_ROWS}.`);
  }
  if (expandedSourceLabels !== OCCBT_EXPECTED_EXPANDED_LABELS) {
    throw new Error(`Found ${expandedSourceLabels} expanded source labels, expected ${OCCBT_EXPECTED_EXPANDED_LABELS}.`);
  }

  const copyrightFile = entries.find(entry => entry.path === "copr.htm");
  if (!copyrightFile) throw new Error("OCCB Traditional ZIP is missing copr.htm.");
  const copyrightText = decodeUsfmUtf8(copyrightFile.bytes, copyrightFile.path);
  if (!copyrightText.includes("Creative Commons Attribution Share-Alike license 4.0") ||
      !copyrightText.includes("Copyright © 1979, 2005, 2007, 2012, 2023 by Biblica, Inc.")) {
    throw new Error("OCCB Traditional copyright metadata does not match the approved archive attribution.");
  }

  const report = Object.freeze({
    books: seenBooks.size,
    chapters,
    sourceRows: allRows.length,
    rangeRows,
    expandedSourceLabels,
  });
  const frozenRows = Object.freeze([...allRows]);
  const corpus: VerifiedOccbtTraditionalCorpus = Object.freeze({
    metadata: OCCBT_METADATA,
    revision: OCCBT_ARCHIVE_SHA256,
    sha256: verified.sha256 as typeof OCCBT_ARCHIVE_SHA256,
    sourceRows: frozenRows,
    report,
  });
  verifiedCorpora.add(corpus);
  return corpus;
}

export function assertVerifiedOccbtTraditionalCorpus(
  corpus: VerifiedOccbtTraditionalCorpus,
): asserts corpus is VerifiedOccbtTraditionalCorpus {
  if (!corpus || typeof corpus !== "object" || !verifiedCorpora.has(corpus)) {
    throw new Error("OCCB Traditional corpus was not admitted from the exact pinned archive.");
  }
}

/** Canonical chapter maxima are used by the crosswalk admission rules, not to mutate source rows. */
export function canonicalMaxVerse(book: string, chapter: number): number | undefined {
  const osis = OSIS_BOOKS.find(item => item.id === book)?.osis;
  return osis ? CANONICAL_CHAPTER_VERSE_COUNTS[osis]?.[chapter - 1] : undefined;
}
