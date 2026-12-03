import arbKehm from "./arb-kehm";
import csBkr from "./cs-bkr";
import deTkw from "./de-tkw";
import eeOal from "./ee-oal";
import enAsv from "./en-asv";
import esBes from "./es-bes";
import nyTccl from "./ny-tccl";
import srLatnSrp1865 from "./sr-Latn-srp1865";

/**
 * The translations the app offers, in `/versions` order: English first (the default), then by
 * English language name (Arabic, Chichewa, Czech, Ewe, German, Serbian, Spanish). All but English
 * and German were admitted by `npm run translation:admit`; those two were checked by hand before it
 * existed.
 */
export const translations = [enAsv, arbKehm, nyTccl, csBkr, eeOal, deTkw, srLatnSrp1865, esBes];
