import arbKehm from "./arb-kehm";
import csBkr from "./cs-bkr";
import deTkw from "./de-tkw";
import koOat from "./ko-oat";
import korKorean from "./kor-korean";
import eeOal from "./ee-oal";
import enAsv from "./en-asv";
import enOat from "./en-oat";
import esBes from "./es-bes";
import nyTccl from "./ny-tccl";
import srLatnSrp1865 from "./sr-Latn-srp1865";
import tlDraft from "./tl-draft";

/**
 * The translations the app offers, in `/versions` order: English first (the default), then by
 * English language name (Arabic, Chichewa, Czech, Ewe, German, Korean, Serbian, Spanish, Tagalog).
 * Korean was admitted from its pinned OSIS source by `yarn translation:korean`. Our seeded English
 * and Korean draft text is served inside en-asv and kor-korean (seeded-overrides.ts); standalone
 * English OAT (`en-oat`) is listed alongside `en-asv`, standalone Korean OAT (`ko-oat`) alongside
 * `kor-korean`, and Tagalog (`tl-draft`) under Tagalog.
 */
export const translations = [enAsv, enOat, arbKehm, nyTccl, csBkr, eeOal, deTkw, korKorean, koOat, srLatnSrp1865, esBes, tlDraft];
