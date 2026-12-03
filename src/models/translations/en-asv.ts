import { canonicalBooks } from "../canon";
import { BookRow, defineTranslation } from "./define";

/** English translations use the English names as folders (`songofsolomon`). */
export default defineTranslation(
  {
    id: "en-asv",
    name: "American Standard Version (1901)",
    abbreviation: "ASV",
    language: "English",
    languageCode: "en",
    textDirection: "ltr",
    attribution: "Public domain. Source: wldeh/bible-api.",
  },
  canonicalBooks.map((book): BookRow => [book.id, book.id, book.name, book.chapters]),
);
