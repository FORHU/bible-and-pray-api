import { canonicalBooks } from "../canon";
import { BookRow, defineTranslation } from "./define";

/**
 * Draft Korean translation, translated by AI from the Hebrew (Westminster Leningrad Codex)
 * and Greek (Nestle 1904) and not yet reviewed. Its text is seeded from
 * `prisma/seed/bible/<book>/<chapter>.ko-draft.json` by `yarn translation:seed`; `revision` must
 * match those files (the seeder and test/bible-seed.spec.ts check it). Its seeded chapters are served inside its fallback, which lists it as a seeded override (seeded-overrides.ts); it is not listed or routable on its own.
 */
const names = [
  "창세기",
  "출애굽기",
  "레위기",
  "민수기",
  "신명기",
  "여호수아",
  "사사기",
  "룻기",
  "사무엘상",
  "사무엘하",
  "열왕기상",
  "열왕기하",
  "역대상",
  "역대하",
  "에스라",
  "느헤미야",
  "에스더",
  "욥기",
  "시편",
  "잠언",
  "전도서",
  "아가",
  "이사야",
  "예레미야",
  "예레미야애가",
  "에스겔",
  "다니엘",
  "호세아",
  "요엘",
  "아모스",
  "오바댜",
  "요나",
  "미가",
  "나훔",
  "하박국",
  "스바냐",
  "학개",
  "스가랴",
  "말라기",
  "마태복음",
  "마가복음",
  "누가복음",
  "요한복음",
  "사도행전",
  "로마서",
  "고린도전서",
  "고린도후서",
  "갈라디아서",
  "에베소서",
  "빌립보서",
  "골로새서",
  "데살로니가전서",
  "데살로니가후서",
  "디모데전서",
  "디모데후서",
  "디도서",
  "빌레몬서",
  "히브리서",
  "야고보서",
  "베드로전서",
  "베드로후서",
  "요한일서",
  "요한이서",
  "요한삼서",
  "유다서",
  "요한계시록",
];

export default defineTranslation(
  {
    id: "ko-draft",
<<<<<<< HEAD
    revision: "35051d13ca23",
=======
    revision: "35051d13ca23",
>>>>>>> origin/staging
    name: "한국어 초안 번역",
    abbreviation: "KO-DRAFT",
    language: "한국어",
    languageCode: "ko",
    textDirection: "ltr",
    source: "seeded",
    // Chapters not seeded yet are served from Korean Revised Version.
    fallback: "kor-korean",
    attribution: "Draft. Translated by AI from the Hebrew Westminster Leningrad Codex (public domain) and the Greek Nestle 1904 text (public domain); not reviewed yet. Seeded from prisma/seed/bible. Chapters not translated yet show the Korean Revised Version (개역한글판), Korean Bible Society, 1961, from seven1m/open-bibles (revision 68b2745a4373).",
  },
  // Canonical id, folder (the id: seeded text has no provider folder), name shown, chapters.
  canonicalBooks.map((book, index): BookRow => [book.id, book.id, names[index], book.chapters]),
);
