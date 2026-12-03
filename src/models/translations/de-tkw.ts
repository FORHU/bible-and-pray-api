import { canonicalBooks } from "../canon";
import { BookRow, defineTranslation } from "./define";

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

export default defineTranslation(
  {
    id: "de-tkw",
    name: "Textbibel von Kautzsch und Weizsäcker",
    abbreviation: "TKW",
    language: "Deutsch",
    languageCode: "de",
    textDirection: "ltr",
    attribution: "Public domain. Source: wldeh/bible-api.",
  },
  canonicalBooks.map((book, index): BookRow => {
    const [folder, name, chapters] = german[index];
    return [book.id, folder, name, chapters ?? book.chapters];
  }),
);
