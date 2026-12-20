import enDraft from "./en-draft";
import koDraft from "./ko-draft";

/**
 * Draft translations: seeded from `prisma/seed/bible/` and hidden from readers. Only staff
 * (admin, moderator) see them in `/versions` and can read them; voice-overs, circles, reading
 * history and offline downloads do not know them (they look translations up with
 * `findTranslation`, which holds published ones only). To offer one to readers, drop its status
 * and move it into `index.ts`.
 *
 * en-draft and ko-draft reach readers through en-asv and kor-korean instead: their seeded
 * chapters override those translations' text (see seeded-overrides.ts).
 */
export const draftTranslations = [enDraft, koDraft];
