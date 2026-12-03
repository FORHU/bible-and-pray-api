export const revision = "1d6987e268fcadb1e96ceb487e3d365a5e837f4a";

/**
 * The 66 canonical books in reading order: our book id (stable across every translation and used
 * by voice-overs and purchases), the English name, the chapter count in the English translations
 * and the verse count (KJV numbering; 31,102 in all).
 */
const canon: [string, number, number][] = [
  ["Genesis", 50, 1533], ["Exodus", 40, 1213], ["Leviticus", 27, 859], ["Numbers", 36, 1288],
  ["Deuteronomy", 34, 959], ["Joshua", 24, 658], ["Judges", 21, 618], ["Ruth", 4, 85],
  ["1 Samuel", 31, 810], ["2 Samuel", 24, 695], ["1 Kings", 22, 816], ["2 Kings", 25, 719],
  ["1 Chronicles", 29, 942], ["2 Chronicles", 36, 822], ["Ezra", 10, 280], ["Nehemiah", 13, 406],
  ["Esther", 10, 167], ["Job", 42, 1070], ["Psalms", 150, 2461], ["Proverbs", 31, 915],
  ["Ecclesiastes", 12, 222], ["Song of Solomon", 8, 117], ["Isaiah", 66, 1292], ["Jeremiah", 52, 1364],
  ["Lamentations", 5, 154], ["Ezekiel", 48, 1273], ["Daniel", 12, 357], ["Hosea", 14, 197],
  ["Joel", 3, 73], ["Amos", 9, 146], ["Obadiah", 1, 21], ["Jonah", 4, 48], ["Micah", 7, 105],
  ["Nahum", 3, 47], ["Habakkuk", 3, 56], ["Zephaniah", 3, 53], ["Haggai", 2, 38],
  ["Zechariah", 14, 211], ["Malachi", 4, 55], ["Matthew", 28, 1071], ["Mark", 16, 678],
  ["Luke", 24, 1151], ["John", 21, 879], ["Acts", 28, 1007], ["Romans", 16, 433],
  ["1 Corinthians", 16, 437], ["2 Corinthians", 13, 257], ["Galatians", 6, 149], ["Ephesians", 6, 155],
  ["Philippians", 4, 104], ["Colossians", 4, 95], ["1 Thessalonians", 5, 89], ["2 Thessalonians", 3, 47],
  ["1 Timothy", 6, 113], ["2 Timothy", 4, 83], ["Titus", 3, 46], ["Philemon", 1, 25], ["Hebrews", 13, 303],
  ["James", 5, 108], ["1 Peter", 5, 105], ["2 Peter", 3, 61], ["1 John", 5, 105], ["2 John", 1, 13],
  ["3 John", 1, 14], ["Jude", 1, 25], ["Revelation", 22, 404],
];

export type CanonicalBook = { id: string; name: string; order: number; chapters: number; verses: number };

export const canonicalBooks: CanonicalBook[] = canon.map(([name, chapters, verses], index) => ({
  id: name.toLowerCase().replace(/ /g, ""),
  name,
  order: index + 1,
  chapters,
  verses,
}));

export const totalVerses = canonicalBooks.reduce((sum, book) => sum + book.verses, 0);

export const findCanonicalBook = (id: string) => canonicalBooks.find(book => book.id === id);

/** A book as one translation has it: localized name, provider folder and its own chapter count. */
export type TranslationBook = CanonicalBook & { folder: string };

export type Translation = {
  id: string;
  name: string;
  abbreviation: string;
  language: string;
  languageCode: string;
  attribution: string;
  books: TranslationBook[];
};

/** English translations use the English names as folders (`songofsolomon`). */
const englishBooks: TranslationBook[] = canonicalBooks.map(book => ({ ...book, folder: book.id }));

/**
 * Kautzsch–Weizsäcker folders and names, in canonical order. "1.chonik" is the provider's own
 * spelling of the folder; the name shown is spelled correctly. Joel and Malachi follow the Hebrew
 * chapter division (4 and 3 chapters).
 */
const german: [string, string, number?][] = [
  ["1.mose", "1. Mose"], ["2.mose", "2. Mose"], ["3.mose", "3. Mose"], ["4.mose", "4. Mose"],
  ["5.mose", "5. Mose"], ["josua", "Josua"], ["richter", "Richter"], ["ruth", "Ruth"],
  ["1.samuel", "1. Samuel"], ["2.samuel", "2. Samuel"], ["1.könige", "1. Könige"], ["2.könige", "2. Könige"],
  ["1.chonik", "1. Chronik"], ["2.chronik", "2. Chronik"], ["esra", "Esra"], ["nehemia", "Nehemia"],
  ["esther", "Esther"], ["hiob", "Hiob"], ["psalmen", "Psalmen"], ["sprüche", "Sprüche"],
  ["prediger", "Prediger"], ["hohelied", "Hohelied"], ["jesaja", "Jesaja"], ["jeremia", "Jeremia"],
  ["klagelieder", "Klagelieder"], ["hesekiel", "Hesekiel"], ["daniel", "Daniel"], ["hosea", "Hosea"],
  ["joel", "Joel", 4], ["amos", "Amos"], ["obadja", "Obadja"], ["jona", "Jona"], ["micha", "Micha"],
  ["nahum", "Nahum"], ["habakuk", "Habakuk"], ["zephanja", "Zephanja"], ["haggai", "Haggai"],
  ["sacharja", "Sacharja"], ["maleachi", "Maleachi", 3], ["matthäus", "Matthäus"], ["markus", "Markus"],
  ["lukas", "Lukas"], ["johannes", "Johannes"], ["apostelgeschichte", "Apostelgeschichte"], ["römer", "Römer"],
  ["1.korinther", "1. Korinther"], ["2.korinther", "2. Korinther"], ["galater", "Galater"], ["epheser", "Epheser"],
  ["philipper", "Philipper"], ["kolosser", "Kolosser"], ["1.thessalonicher", "1. Thessalonicher"],
  ["2.thessalonicher", "2. Thessalonicher"], ["1.timotheus", "1. Timotheus"], ["2.timotheus", "2. Timotheus"],
  ["titus", "Titus"], ["philemon", "Philemon"], ["hebräer", "Hebräer"], ["jakobus", "Jakobus"],
  ["1.petrus", "1. Petrus"], ["2.petrus", "2. Petrus"], ["1.johannes", "1. Johannes"], ["2.johannes", "2. Johannes"],
  ["3.johannes", "3. Johannes"], ["judas", "Judas"], ["offenbarung", "Offenbarung"],
];

const germanBooks: TranslationBook[] = canonicalBooks.map((book, index) => {
  const [folder, name, chapters] = german[index];
  return { ...book, folder, name, chapters: chapters ?? book.chapters };
});

/**
 * The translations the app offers, first one the default. Only public-domain texts whose wldeh
 * data is clean scripture. Left out for now: KJV (every chapter is repeated and translators'
 * footnotes are spliced into about one verse in six) and the public-domain Spanish sources
 * (cross-references spliced into the verse text).
 */
export const translations: Translation[] = [
  {
    id: "en-asv",
    name: "American Standard Version (1901)",
    abbreviation: "ASV",
    language: "English",
    languageCode: "en",
    attribution: "Public domain. Source: wldeh/bible-api.",
    books: englishBooks,
  },
  {
    id: "de-tkw",
    name: "Textbibel von Kautzsch und Weizsäcker",
    abbreviation: "TKW",
    language: "Deutsch",
    languageCode: "de",
    attribution: "Public domain. Source: wldeh/bible-api.",
    books: germanBooks,
  },
];

export const defaultTranslation = translations[0];

/** Kept for callers that only know the original single translation. */
export const translation = defaultTranslation;
export const books = englishBooks.map(({ id, name, order, chapters }) => ({ id, name, order, chapters }));

export const findTranslation = (id: string) => translations.find(item => item.id === id);

export const findTranslationBook = (version: string, book: string) =>
  findTranslation(version)?.books.find(item => item.id === book);

/** What `/versions` sends: everything but the book table. */
export const publicTranslation = ({ books: _books, ...rest }: Translation) => rest;

/** What `/:version/books` sends for one book. */
export const publicBook = ({ folder: _folder, ...rest }: TranslationBook) => rest;

export type ChapterRef = { version: string; book: string; chapter: number };
export type Verse = { verse: number; text: string };

export class ScriptureError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}
