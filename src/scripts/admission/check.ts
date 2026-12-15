/** A row of a provider chapter file (`data` of `…/chapters/<n>.json`), not yet trusted. */
export type ProviderRow = { book?: unknown; chapter?: unknown; verse?: unknown; text?: unknown };

export type ChapterCheck = {
  /** Problems that keep the translation out. */
  problems: string[];
  /** Verse numbers missing from 1 to the last verse: reported, not blocking. */
  gaps: number[];
  /** Verses in the chapter, each counted once. */
  verses: number;
};

/** Finds damaged UTF-8 decoding in a chapter and reports the affected verse reference. */
export function checkReplacementCharacters(folder: string, chapter: number, rows: ProviderRow[]): string[] {
  return rows.flatMap(row => {
    if (typeof row.text !== "string" || !row.text.includes("\uFFFD")) return [];
    return [`${folder} ${chapter}:${String(row.verse ?? "")}: contains Unicode replacement character U+FFFD`];
  });
}

/** "1 Juan" and "1juan" name the same book, as `fetchChapter` compares them. */
const key = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s/g, "");

/**
 * Checks one chapter file of [folder]: every row belongs to the book and chapter, verse numbers are
 * whole numbers (no merged ranges like "2-15") with no repeats, no verse is empty, and no translator
 * note is glued into a verse ("…Kefa,”1:12 Yaani Petro. na…": chapter and verse stuck to a word).
 */
export function checkChapter(folder: string, chapter: number, rows: ProviderRow[]): ChapterCheck {
  const problems: string[] = checkReplacementCharacters(folder, chapter, rows);
  if (rows.length === 0) problems.push(`${folder} ${chapter}: no verses`);
  const seen = new Set<number>();
  for (const row of rows) {
    const id = String(row.verse ?? "");
    const at = `${folder} ${chapter}:${id}`;
    if (typeof row.book !== "string" || key(row.book) !== key(folder)) problems.push(`${at}: belongs to book ${String(row.book)}`);
    if (String(row.chapter) !== String(chapter)) problems.push(`${at}: belongs to chapter ${String(row.chapter)}`);
    if (!/^[1-9]\d*$/.test(id)) {
      problems.push(`${at}: verse number is not a whole number`);
      continue;
    }
    const verse = Number(id);
    if (seen.has(verse)) problems.push(`${at}: repeated`);
    seen.add(verse);
    const text = typeof row.text === "string" ? row.text.trim() : "";
    // Invisible format characters (such as the right-to-left mark in "1:6", U+200F) hide a marker.
    const visible = text.replace(/\p{Cf}/gu, "");
    if (text === "") problems.push(`${at}: empty`);
    else if (new RegExp(String.raw`\S${chapter}[:.]${verse}(\s|$)`, "u").test(visible)) {
      problems.push(`${at}: translator note glued into the verse: ${text.slice(0, 80)}`);
    }
  }
  const last = Math.max(0, ...seen);
  const gaps: number[] = [];
  for (let verse = 1; verse <= last; verse++) if (!seen.has(verse)) gaps.push(verse);
  return { problems, gaps, verses: seen.size };
}
