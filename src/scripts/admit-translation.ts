/**
 * Admits wldeh/bible-api texts as translations the app offers:
 *
 *   npm run translation:admit -- es-bes arb-kehm
 *
 * Each id needs an entry in src/scripts/admission/sources.ts. For each, the script reads every
 * chapter at the pinned revision, matches the localized book folders to our canonical books by
 * their shape (verses per chapter, against the ASV), checks the whole text, and writes
 * src/models/translations/<id>.ts. A text with problems is reported and nothing is written for it.
 * Add each written file to src/models/translations/index.ts by hand.
 *
 * Set GITHUB_TOKEN to lift GitHub's limit of 60 unauthenticated folder listings an hour.
 */
import axios from "axios";
import fs from "fs";
import path from "path";
import { canonicalBooks, revision } from "../models/bible.model";
import type { BookRow } from "../models/translations/define";
import { normalizeRows, providerGet, repairLetters } from "../services/bible.service";
import { checkChapter, ProviderRow } from "./admission/check";
import { matchFolders, Shape } from "./admission/match";
import { renderTranslation } from "./admission/render";
import { sources } from "./admission/sources";

const parallel = 8;

/** Runs [work] over [items], [size] at a time, keeping their order. */
async function pool<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index]);
      }
    }),
  );
  return results;
}

/** A chapter's rows, or null when the book has no such chapter. Retries the provider's hiccups. */
async function readChapter(id: string, folder: string, chapter: number): Promise<ProviderRow[] | null> {
  const file = `${encodeURIComponent(id)}/books/${encodeURIComponent(folder)}/chapters/${chapter}.json`;
  for (let attempt = 1; ; attempt++) {
    try {
      const body = (await providerGet(file)).data as { data?: unknown };
      if (!Array.isArray(body?.data)) throw new Error(`${file} has no data array`);
      return body.data as ProviderRow[];
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 404) return null;
      if (attempt === 4) throw error;
      await new Promise(resolve => setTimeout(resolve, attempt * 2000));
    }
  }
}

/** Every chapter of a book folder, chapter 1 first, read until the first missing chapter. */
async function readBook(id: string, folder: string): Promise<ProviderRow[][]> {
  const chapters: ProviderRow[][] = [];
  for (let n = 1; ; n++) {
    const rows = await readChapter(id, folder, n);
    if (rows === null) return chapters;
    chapters.push(rows);
  }
}

async function listFolders(id: string): Promise<string[]> {
  const url = `https://api.github.com/repos/wldeh/bible-api/contents/bibles/${encodeURIComponent(id)}/books?ref=${revision}`;
  const token = process.env.GITHUB_TOKEN;
  const { data } = await axios.get<{ name: string; type: string }[]>(url, {
    timeout: 15000,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return data.filter(item => item.type === "dir").map(item => item.name);
}

async function admit(id: string, english: Map<string, Shape>): Promise<boolean> {
  const { map, names, ...meta } = sources[id];
  const folders = await listFolders(id);
  console.log(`\n${id}: ${folders.length} book folders. Reading every chapter…`);
  const problems: string[] = [];
  const review: string[] = [];
  if (folders.length !== canonicalBooks.length) {
    problems.push(`${folders.length} book folders, expected ${canonicalBooks.length}`);
  }

  const books = new Map<string, ProviderRow[][]>();
  const shapes = new Map<string, Shape>();
  await pool(folders, parallel, async folder => {
    // Checked as the API will serve them: with the repairs this text was admitted with.
    const chapters = (await readBook(id, folder)).map(
      (rows, index) => normalizeRows(rows, folder, index + 1, meta) as ProviderRow[],
    );
    if (chapters.length === 0) problems.push(`${folder}: no chapters`);
    const shape = chapters.map((rows, index) => {
      const check = checkChapter(folder, index + 1, rows);
      problems.push(...check.problems);
      if (check.gaps.length > 0) review.push(`${folder} ${index + 1}: no verse ${check.gaps.join(", ")}`);
      return check.verses;
    });
    books.set(folder, chapters);
    shapes.set(folder, shape);
  });

  const match = matchFolders(shapes, english, map);
  for (const { folder, candidates } of match.ambiguous) {
    problems.push(`${folder}: fits ${candidates.join(" or ")} as well as another folder does; map it in sources.ts`);
  }
  for (const bookId of match.missing) problems.push(`${bookId}: no folder matched`);

  if (problems.length > 0) {
    console.log(`${id}: NOT ADMITTED. ${problems.length} problem(s):`);
    for (const problem of problems.slice(0, 50)) console.log(`  ${problem}`);
    if (problems.length > 50) console.log(`  …and ${problems.length - 50} more`);
    return false;
  }

  const rows = canonicalBooks.map((book): BookRow => {
    const folder = match.matched.get(book.id)!;
    const chapters = books.get(folder)!;
    const verses = shapes.get(folder)!.reduce((sum, n) => sum + n, 0);
    if (chapters.length !== book.chapters) {
      review.push(`${book.id} (${folder}): ${chapters.length} chapters; the English text has ${book.chapters}`);
    }
    if (verses !== book.verses) review.push(`${book.id} (${folder}): ${verses} verses; the canon counts ${book.verses}`);
    const name = names?.[book.id] ?? repairLetters(String(chapters[0][0].book).trim(), meta.letters);
    return [book.id, folder, name, chapters.length];
  });

  const file = path.join(__dirname, "../models/translations", `${id}.ts`);
  fs.writeFileSync(file, renderTranslation({ id, ...meta }, rows));
  console.log(`${id}: admitted. Wrote ${path.relative(process.cwd(), file)}; add it to src/models/translations/index.ts.`);
  console.log(`${id}: ${review.length} item(s) to review (not blocking):`);
  for (const item of review) console.log(`  ${item}`);
  return true;
}

async function main() {
  const ids = process.argv.slice(2);
  const unknown = ids.filter(id => !(id in sources));
  if (ids.length === 0 || unknown.length > 0) {
    if (unknown.length > 0) console.error(`No entry in src/scripts/admission/sources.ts for: ${unknown.join(", ")}`);
    console.error("Usage: npm run translation:admit -- <wldeh-id> [more ids]");
    process.exitCode = 1;
    return;
  }
  console.log("Reading the English text (ASV) for the shape of each book…");
  const english = new Map(
    await pool(canonicalBooks, parallel, async book => {
      const chapters = await readBook("en-asv", book.id);
      return [book.id, chapters.map(rows => rows.length)] as [string, Shape];
    }),
  );
  for (const id of ids) {
    if (!(await admit(id, english))) process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
