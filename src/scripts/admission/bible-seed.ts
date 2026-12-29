import crypto from "crypto";
import fs from "fs";
import path from "path";
import { canonicalBooks, findCanonicalBook } from "../../models/canon";

/**
 * Seed files for translations whose text we keep ourselves:
 *
 *   prisma/seed/bible/<book id>/<chapter>.<translation id>.json
 *   { "book": "job", "chapter": 28, "verses": [{ "verse": 1, "text": "..." }, ...] }
 *
 * One folder per canonical book (the API's book ids), one file per chapter per translation.
 */

export type SeedVerse = { verse: number; text: string };
export type SeedChapter = { translation: string; book: string; chapter: number; verses: SeedVerse[]; file: string };
export type SeedTranslation = { id: string; revision?: string; source?: string };
export type SeedPlan = { id: string; revision: string; chapters: SeedChapter[] };

export class SeedError extends Error {}

/** `<chapter>.<translation id>.json`; translation ids are like `en-asv` or `sr-Latn-srp1865`. */
const SEED_FILE = /^([1-9]\d*)\.([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\.json$/;

/**
 * Verses (KJV numbering, which the app uses) that the Greek Nestle 1904 text does not have. A seed
 * chapter may leave out exactly these: the other verses keep their numbers and the missing number
 * is noted in that chapter's review notes, not filled from another text. Any other gap is still a
 * missing verse. Keyed by "<book id> <chapter>".
 */
export const omittedVerses: Readonly<Record<string, readonly number[]>> = {
  "matthew 17": [21],
  "matthew 18": [11],
  "matthew 23": [14],
  "mark 7": [16],
  "mark 9": [44, 46],
  "mark 11": [26],
  "mark 15": [28],
  "luke 17": [36],
  "luke 23": [17],
  "acts 8": [37],
  "acts 15": [34],
  "acts 24": [7],
  "acts 28": [29],
  "romans 16": [24],
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Checks one parsed file against where it sits; throws a SeedError naming the file. */
export function parseSeedChapter(file: string, book: string, chapter: number, translation: string, raw: unknown): SeedChapter {
  const fail = (message: string): never => {
    throw new SeedError(`${file}: ${message}`);
  };
  const canonical = findCanonicalBook(book) ?? fail(`unknown book "${book}"`);
  if (chapter > canonical.chapters) fail(`${book} has ${canonical.chapters} chapters, not ${chapter}`);
  if (!isPlainObject(raw)) return fail("must be a JSON object");
  const extra = Object.keys(raw).filter(key => !["book", "chapter", "verses"].includes(key));
  if (extra.length > 0) fail(`unexpected field ${extra.map(key => `"${key}"`).join(", ")}`);
  if (raw.book !== book) fail(`"book" is ${JSON.stringify(raw.book)}, but the file is in the ${book} folder`);
  if (raw.chapter !== chapter) fail(`"chapter" is ${JSON.stringify(raw.chapter)}, but the file name says ${chapter}`);
  if (!Array.isArray(raw.verses) || raw.verses.length === 0) fail(`"verses" must be a non-empty list`);
  const omitted = omittedVerses[`${book} ${chapter}`] ?? [];
  let expected = 1;
  const verses = (raw.verses as unknown[]).map((row, index): SeedVerse => {
    const at = `verse ${index + 1}`;
    if (!isPlainObject(row)) return fail(`${at} must be an object`);
    const keys = Object.keys(row).filter(key => !["verse", "text"].includes(key));
    if (keys.length > 0) fail(`${at} has unexpected field ${keys.map(key => `"${key}"`).join(", ")}`);
    // Verses run 1, 2, 3... with no gaps: a gap is a missing verse, not a numbering choice. The
    // one exception is a verse the source text does not have (omittedVerses), which may be skipped.
    while (row.verse !== expected && omitted.includes(expected)) expected += 1;
    if (row.verse !== expected) fail(`expected verse ${expected}, found ${JSON.stringify(row.verse)}`);
    const verse = expected;
    expected += 1;
    const text = row.text;
    if (typeof text !== "string" || text.trim() === "") return fail(`${at} has no text`);
    if (text !== text.trim()) fail(`${at} has spaces at its start or end`);
    if (text !== text.normalize("NFC")) fail(`${at} is not in Unicode NFC form`);
    if (/[<>]/.test(text)) fail(`${at} contains markup`);
    return { verse, text };
  });
  return { translation, book, chapter, verses, file };
}

/** Every seed file under [root], checked; an empty list when the folder does not exist. */
export function readSeedFolder(root: string): SeedChapter[] {
  if (!fs.existsSync(root)) return [];
  const chapters: SeedChapter[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".")) continue;
    if (!entry.isDirectory()) throw new SeedError(`${entry.name}: expected a book folder`);
    if (!findCanonicalBook(entry.name)) throw new SeedError(`${entry.name}: not a canonical book id`);
    const folder = path.join(root, entry.name);
    for (const name of fs.readdirSync(folder).sort()) {
      if (name.startsWith(".")) continue;
      const file = `${entry.name}/${name}`;
      const match = SEED_FILE.exec(name);
      if (!match) throw new SeedError(`${file}: expected <chapter>.<translation id>.json`);
      let raw: unknown;
      try {
        raw = JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
      } catch (error) {
        throw new SeedError(`${file}: not valid JSON (${(error as Error).message})`);
      }
      chapters.push(parseSeedChapter(file, entry.name, Number(match[1]), match[2], raw));
    }
  }
  return chapters;
}

/** True for first-party OAT seed editions (`ko-oat`, future `en-oat`, `tl-oat`). */
export const isOatTranslationId = (id: string) => /^[a-z]{2,3}-oat$/.test(id);

/**
 * Reads both legacy seeded translations (`bibleRoot`, e.g. `prisma/seed/bible`) and standalone
 * OAT translations (`oatRoot`, e.g. `prisma/seed/oat`), enforcing strict folder separation so OAT
 * files can never be placed under `prisma/seed/bible/` or vice versa.
 */
export function readSeedRoots({ bibleRoot, oatRoot }: { bibleRoot: string; oatRoot: string }): SeedChapter[] {
  const bibleChapters = readSeedFolder(bibleRoot);
  for (const chapter of bibleChapters) {
    if (isOatTranslationId(chapter.translation)) {
      throw new SeedError(`${chapter.file}: OAT translation "${chapter.translation}" must live in prisma/seed/oat/, not prisma/seed/bible/`);
    }
  }
  const oatChapters = readSeedFolder(oatRoot);
  for (const chapter of oatChapters) {
    if (!isOatTranslationId(chapter.translation)) {
      throw new SeedError(`${chapter.file}: non-OAT translation "${chapter.translation}" must live in prisma/seed/bible/, not prisma/seed/oat/`);
    }
  }
  return [...bibleChapters, ...oatChapters];
}

const bookOrder = new Map(canonicalBooks.map(book => [book.id, book.order]));

/**
 * A translation's text version: the first 12 hex digits of a SHA-256 over its chapters in
 * canonical order. Any change to the text gives a new revision, so its rows are new rows and a
 * cached copy of the old text is never mistaken for the new one.
 */
export function seedRevision(chapters: SeedChapter[]): string {
  const ordered = [...chapters].sort(
    (a, b) => (bookOrder.get(a.book) ?? 0) - (bookOrder.get(b.book) ?? 0) || a.chapter - b.chapter,
  );
  const payload = JSON.stringify(ordered.map(({ book, chapter, verses }) => ({
    book,
    chapter,
    verses: verses.map(({ verse, text }) => ({ verse, text })),
  })));
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 12);
}

/**
 * Matches seed files to translations: every file belongs to a seeded translation, every seeded
 * translation has files, and each one's `revision` is the one its files give. Throws a SeedError
 * listing every problem.
 */
export function planSeed(chapters: SeedChapter[], translations: SeedTranslation[]): SeedPlan[] {
  const problems: string[] = [];
  const byId = new Map<string, SeedChapter[]>();
  for (const chapter of chapters) {
    byId.set(chapter.translation, [...(byId.get(chapter.translation) ?? []), chapter]);
  }
  for (const id of byId.keys()) {
    const translation = translations.find(item => item.id === id);
    if (!translation) problems.push(`${id}: no translation with this id (add src/models/translations/${id}.ts)`);
    else if (translation.source !== "seeded") problems.push(`${id}: its translation is not marked source: "seeded"`);
  }
  const plans: SeedPlan[] = [];
  for (const translation of translations.filter(item => item.source === "seeded")) {
    const own = byId.get(translation.id) ?? [];
    if (own.length === 0) {
      problems.push(`${translation.id}: no seed files in ${isOatTranslationId(translation.id) ? "prisma/seed/oat" : "prisma/seed/bible"}`);
      continue;
    }
    const revision = seedRevision(own);
    if (translation.revision !== revision) {
      problems.push(
        `${translation.id}: revision in src/models/translations/${translation.id}.ts is ${JSON.stringify(translation.revision)}, ` +
          `but its seed files give "${revision}". Set revision: "${revision}".`,
      );
      continue;
    }
    plans.push({ id: translation.id, revision, chapters: own });
  }
  if (problems.length > 0) throw new SeedError(problems.join("\n"));
  return plans;
}
