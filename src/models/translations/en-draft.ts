import { canonicalBooks } from "../canon";
import { BookRow, defineTranslation } from "./define";

/**
 * Draft English translation, translated by AI from the Hebrew (Westminster Leningrad Codex)
 * and Greek (Nestle 1904) and not yet reviewed. Its text is seeded from
 * `prisma/seed/bible/<book>/<chapter>.en-draft.json` by `yarn translation:seed`; `revision` must
 * match those files (the seeder and test/bible-seed.spec.ts check it). Its seeded chapters are served inside its fallback, which lists it as a seeded override (seeded-overrides.ts); on its own it is a staff-only draft.
 */
export default defineTranslation(
  {
    id: "en-draft",
    revision: "ded05d2bf94d",
    name: "English draft translation",
    abbreviation: "EN-DRAFT",
    language: "English",
    languageCode: "en",
    textDirection: "ltr",
    source: "seeded",
    status: "draft",
    // Chapters not seeded yet are served from English (ASV).
    fallback: "en-asv",
    attribution: "Draft. Translated by AI from the Hebrew Westminster Leningrad Codex (public domain) and the Greek Nestle 1904 text (public domain); not reviewed yet. Seeded from prisma/seed/bible. Chapters not translated yet show the American Standard Version (1901, public domain), from wldeh/bible-api.",
  },
  canonicalBooks.map((book): BookRow => [book.id, book.id, book.name, book.chapters]),
);
