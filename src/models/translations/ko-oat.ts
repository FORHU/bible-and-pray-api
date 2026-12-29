import { BookRow, defineTranslation } from "./define";

/**
 * Standalone Korean Open AI Translation (`ko-oat`), translated directly from the pinned
 * Westminster Leningrad Codex (WLC) v4.20 Hebrew/Aramaic text (and future pinned Nestle 1904
 * Greek text once approved for NT) and not yet human-approved.
 *
 * Its text lives separately under `prisma/seed/oat/<book>/<chapter>.ko-oat.json` (never inside
 * `prisma/seed/bible/`) and is seeded by `yarn translation:seed`. `revision` must match those
 * files (the seeder and `test/bible-seed.spec.ts` verify it).
 *
 * No `fallback` is configured on purpose: untranslated chapters return an explicit 404
 * ("This chapter is not translated yet.") rather than silently serving KRV 1961 as OAT.
 */
const books: BookRow[] = [
  ["genesis", "genesis", "창세기", 50],
  ["exodus", "exodus", "출애굽기", 40],
  ["leviticus", "leviticus", "레위기", 27],
  ["numbers", "numbers", "민수기", 36],
  ["deuteronomy", "deuteronomy", "신명기", 34],
  ["joshua", "joshua", "여호수아", 24],
  ["judges", "judges", "사사기", 21],
  ["ruth", "ruth", "룻기", 4],
  ["1samuel", "1samuel", "사무엘상", 31],
  ["2samuel", "2samuel", "사무엘하", 24],
  ["1kings", "1kings", "열왕기상", 22],
  ["2kings", "2kings", "열왕기하", 25],
  ["1chronicles", "1chronicles", "역대상", 29],
  ["2chronicles", "2chronicles", "역대하", 36],
  ["ezra", "ezra", "에스라", 10],
  ["nehemiah", "nehemiah", "느헤미야", 13],
  ["esther", "esther", "에스더", 10],
  ["job", "job", "욥기", 42],
  ["psalms", "psalms", "시편", 150],
  ["proverbs", "proverbs", "잠언", 31],
  ["ecclesiastes", "ecclesiastes", "전도서", 12],
  ["songofsolomon", "songofsolomon", "아가", 8],
  ["isaiah", "isaiah", "이사야", 66],
  ["jeremiah", "jeremiah", "예레미야", 52],
  ["lamentations", "lamentations", "예레미야애가", 5],
  ["ezekiel", "ezekiel", "에스겔", 48],
  ["daniel", "daniel", "다니엘", 12],
  ["hosea", "hosea", "호세아", 14],
  ["joel", "joel", "요엘", 3],
  ["amos", "amos", "아모스", 9],
  ["obadiah", "obadiah", "오바댜", 1],
  ["jonah", "jonah", "요나", 4],
  ["micah", "micah", "미가", 7],
  ["nahum", "nahum", "나훔", 3],
  ["habakkuk", "habakkuk", "하박국", 3],
  ["zephaniah", "zephaniah", "스바냐", 3],
  ["haggai", "haggai", "학개", 2],
  ["zechariah", "zechariah", "스가랴", 14],
  ["malachi", "malachi", "말라기", 4],
  ["matthew", "matthew", "마태복음", 28],
  ["mark", "mark", "마가복음", 16],
  ["luke", "luke", "누가복음", 24],
  ["john", "john", "요한복음", 21],
  ["acts", "acts", "사도행전", 28],
  ["romans", "romans", "로마서", 16],
  ["1corinthians", "1corinthians", "고린도전서", 16],
  ["2corinthians", "2corinthians", "고린도후서", 13],
  ["galatians", "galatians", "갈라디아서", 6],
  ["ephesians", "ephesians", "에베소서", 6],
  ["philippians", "philippians", "빌립보서", 4],
  ["colossians", "colossians", "골로새서", 4],
  ["1thessalonians", "1thessalonians", "데살로니가전서", 5],
  ["2thessalonians", "2thessalonians", "데살로니가후서", 3],
  ["1timothy", "1timothy", "디모데전서", 6],
  ["2timothy", "2timothy", "디모데후서", 4],
  ["titus", "titus", "디도서", 3],
  ["philemon", "philemon", "빌레몬서", 1],
  ["hebrews", "hebrews", "히브리서", 13],
  ["james", "james", "야고보서", 5],
  ["1peter", "1peter", "베드로전서", 5],
  ["2peter", "2peter", "베드로후서", 3],
  ["1john", "1john", "요한일서", 5],
  ["2john", "2john", "요한이서", 1],
  ["3john", "3john", "요한삼서", 1],
  ["jude", "jude", "유다서", 1],
  ["revelation", "revelation", "요한계시록", 22],
];

export default defineTranslation(
  {
    id: "ko-oat",
    revision: "693e9e8c45c4",
    name: "Bible: OAT",
    abbreviation: "OAT",
    language: "한국어",
    languageCode: "ko",
    textDirection: "ltr",
    source: "seeded",
    attribution:
      "Draft — not yet human-approved. Open AI Translation (ko-oat). Old Testament translated directly from the Westminster Leningrad Codex (WLC) v4.20 (public domain) via openscriptures/morphhb @ db6c5c9b46b8f39346f10915ddb1a70dcd429901 (OSHB morphology CC BY 4.0). New Testament translated directly from the Greek Nestle 1904 text (public domain) via biblicalhumanities/Nestle1904 @ 713f28a3b7d4d66132f5aa809fa223fe79762e5d (XML markup CC BY-SA 4.0). Seeded from prisma/seed/oat. Untranslated chapters return an explicit 404 rather than substituting KRV 1961.",
  },
  books,
);
