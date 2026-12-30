import { canonicalBooks } from "../canon";
import { BookRow, defineTranslation } from "./define";

/**
 * Standalone English Open AI Translation (`en-oat`), translated directly from the pinned
 * Westminster Leningrad Codex (WLC) v4.20 Hebrew/Aramaic text (OT) and the pinned Nestle 1904
 * Greek text (NT), and not yet human-approved.
 *
 * Baseline rules live separately in `docs/en-oat-rules.md`.
 *
 * Its text lives separately under `prisma/seed/oat/<book>/<chapter>.en-oat.json` (never inside
 * `prisma/seed/bible/`) and is seeded by `yarn translation:seed`. `revision` must match those
 * files (the seeder and `test/bible-seed.spec.ts` verify it).
 *
 * No `fallback` is configured on purpose: untranslated chapters return an explicit 404
 * ("This chapter is not translated yet.") rather than silently serving `en-asv` or `en-draft`.
 */
export default defineTranslation(
  {
    id: "en-oat",
    revision: "e51723126d32",
    name: "Bible: OAT",
    abbreviation: "OAT",
    language: "English",
    languageCode: "en",
    textDirection: "ltr",
    source: "seeded",
    attribution:
      "Draft — not yet human-approved. Open AI Translation (en-oat). Old Testament translated directly from the Westminster Leningrad Codex (WLC) v4.20 (public domain) via openscriptures/morphhb @ db6c5c9b46b8f39346f10915ddb1a70dcd429901 (OSHB morphology CC BY 4.0). New Testament translated directly from the Greek Nestle 1904 text (public domain) via biblicalhumanities/Nestle1904 @ 713f28a3b7d4d66132f5aa809fa223fe79762e5d (XML markup CC BY-SA 4.0). Seeded from prisma/seed/oat. Untranslated chapters return an explicit 404 rather than substituting ASV 1901.",
  },
  canonicalBooks.map((book): BookRow => [book.id, book.id, book.name, book.chapters]),
);
