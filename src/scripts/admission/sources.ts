import type { TranslationMeta } from "../../models/translations/define";

/**
 * What `npm run translation:admit` needs to know about a wldeh text that the text does not say: how
 * the app names it, its licence credit (from the text's eBible.org copyright page) and which way it
 * runs. [map] settles folders the script cannot tell apart (folder → book id); every text here has
 * Philemon and Jude, one chapter of about 25 verses each. [names] corrects a book name the provider
 * spells wrongly (book id → name); none needs it yet.
 *
 * Two repairs were approved one text at a time, and travel into the translation file so the API
 * applies them too: [letters] fixes letters the provider's copy garbles throughout (found → meant),
 * and [merged] admits a merged verse row by name ("<folder> <chapter>:<first>-<last>"), served as
 * its first verse.
 */
export type Source = Omit<TranslationMeta, "id"> & { map?: Record<string, string>; names?: Record<string, string> };

const biblica = (years: string) =>
  `© ${years} Biblica, Inc. CC BY-SA 4.0 (creativecommons.org/licenses/by-sa/4.0). Source: eBible.org via wldeh/bible-api.`;
const publicDomain = "Public domain. Source: eBible.org via wldeh/bible-api.";

export const sources: Record<string, Source> = {
  "arb-kehm": {
    name: "Ketab El Hayat (New Arabic Version)",
    abbreviation: "KEHM",
    language: "العربية",
    languageCode: "ar",
    textDirection: "rtl",
    attribution: biblica("1988, 1997, 2012"),
    // The translator joined Acts 15:25-26 into one sentence; the only merged row in the text.
    merged: ["أعمال 15:25-26"],
    map: { "فليمون": "philemon", "يهوذا": "jude" },
  },
  // Not admitted: translator notes are glued into about 2,000 verses, hidden behind right-to-left
  // marks (U+200F inside "1:6"). Kept to record why it was tried; it is not in src/models/translations.
  "ckb-okss": {
    name: "Kurdi Sorani Standard (Biblica® Open)",
    abbreviation: "OKSS",
    language: "کوردی",
    languageCode: "ckb",
    textDirection: "rtl",
    attribution: biblica("1998, 2011, 2016, 2020"),
    map: { "فلیمۆن": "philemon", "یەهوزا": "jude" },
  },
  "ny-tccl": {
    name: "Mawu a Mulungu mu Chichewa Chalero (Biblica® Open)",
    abbreviation: "TCCL",
    language: "Chichewa",
    languageCode: "ny",
    textDirection: "ltr",
    attribution: biblica("2002, 2016"),
    map: { filemoni: "philemon", yuda: "jude" },
  },
  "cs-bkr": {
    name: "Bible kralická (1613)",
    abbreviation: "BKR",
    language: "Čeština",
    languageCode: "cs",
    textDirection: "ltr",
    attribution: publicDomain,
    map: { filemonovi: "philemon", "judův": "jude" },
  },
  "ee-oal": {
    name: "Agbenya La (Biblica® Open)",
    abbreviation: "OAL",
    language: "Eʋegbe",
    languageCode: "ee",
    textDirection: "ltr",
    attribution: biblica("1988, 2006, 2020"),
    map: { filemon: "philemon", yuda: "jude" },
  },
  "sr-Latn-srp1865": {
    name: "Biblija, prevod Daničić–Karadžić (1865)",
    abbreviation: "DK",
    language: "Srpski",
    languageCode: "sr",
    textDirection: "ltr",
    attribution: publicDomain,
    // The provider's copy shows č, ć and đ as è, æ and ð (a Windows-1250 text read as Windows-1252).
    letters: { "è": "č", "æ": "ć", "ð": "đ", "È": "Č", "Æ": "Ć", "Ð": "Đ" },
    map: { filemonu: "philemon", judina: "jude" },
  },
  "es-bes": {
    name: "La Biblia en Español Sencillo",
    abbreviation: "BES",
    language: "Español",
    languageCode: "es",
    textDirection: "ltr",
    attribution: publicDomain,
    map: { "filemón": "philemon", judas: "jude" },
  },
};
