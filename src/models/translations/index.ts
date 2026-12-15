import arbKehm from "./arb-kehm";
import csBkr from "./cs-bkr";
import deTkw from "./de-tkw";
import korKorean from "./kor-korean";
import eeOal from "./ee-oal";
import enAsv from "./en-asv";
import esBes from "./es-bes";
import nyTccl from "./ny-tccl";
import srLatnSrp1865 from "./sr-Latn-srp1865";

/**
 * The translations the app offers, in `/versions` order: English first (the default), then by
 * English language name (Arabic, Chichewa, Czech, Ewe, German, Korean, Serbian, Spanish). Korean
 * was admitted from its pinned OSIS source by `yarn translation:korean`.
 */
export const translations = [enAsv, arbKehm, nyTccl, csBkr, eeOal, deTkw, korKorean, srLatnSrp1865, esBes];
