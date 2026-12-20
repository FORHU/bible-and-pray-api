import enDraft from "./en-draft";
import koDraft from "./ko-draft";
import tlDraft from "./tl-draft";

/**
 * Draft translations: seeded from `prisma/seed/bible/` and hidden from readers. Only staff
 * (admin, moderator) see them in `/versions` and can read them; voice-overs, circles, reading
 * history and offline downloads do not know them (they look translations up with
 * `findTranslation`, which holds published ones only). To publish one, set its `status` to
 * "published" and move it into `index.ts`.
 */
export const draftTranslations = [enDraft, koDraft, tlDraft];
