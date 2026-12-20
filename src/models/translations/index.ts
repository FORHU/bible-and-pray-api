import arbKehm from "./arb-kehm";
import csBkr from "./cs-bkr";
import deTkw from "./de-tkw";
import korKorean from "./kor-korean";
import eeOal from "./ee-oal";
import enAsv from "./en-asv";
import enDraft from "./en-draft";
import esBes from "./es-bes";
import koDraft from "./ko-draft";
import nyTccl from "./ny-tccl";
import srLatnSrp1865 from "./sr-Latn-srp1865";
import tlDraft from "./tl-draft";

/**
 * The translations the app offers, in `/versions` order: English first (the default), then by
 * English language name (Arabic, Chichewa, Czech, Ewe, German, Korean, Serbian, Spanish, Tagalog), each
 * language's own seeded translation right after its published one. Korean was admitted from its
 * pinned OSIS source by `yarn translation:korean`. The English, Korean and Taglish translations we
 * seed ourselves (en-draft, ko-draft, tl-draft) are offered to every reader (Joel, 2026-12-20).
 */
export const translations = [enAsv, enDraft, arbKehm, nyTccl, csBkr, eeOal, deTkw, korKorean, koDraft, srLatnSrp1865, esBes, tlDraft];
