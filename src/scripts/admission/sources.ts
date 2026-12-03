import type { TranslationMeta } from "../../models/translations/define";

/**
 * What `npm run translation:admit` needs to know about a wldeh text that the text does not say: how
 * the app names it, its licence credit (from the text's eBible.org copyright page) and which way it
 * runs. [map] settles folders the script cannot tell apart (folder → book id); every text here has
 * Philemon and Jude, one chapter of about 25 verses each. [names] corrects a book name the provider
 * spells wrongly (book id → name); none needs it yet.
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
    map: { "فليمون": "philemon", "يهوذا": "jude" },
  },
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
