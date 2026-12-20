import type { Translation } from "../bible.model";

/**
 * Draft translations: seeded from `prisma/seed/bible/` and hidden from readers. Only staff
 * (admin, moderator) see them in `/versions` and can read them; voice-overs, circles, reading
 * history and offline downloads do not know them (they look translations up with
 * `findTranslation`, which holds published ones only). Give one `status: "draft"` and list it
 * here to hide it; to offer it to readers, drop its status and move it into `index.ts`.
 *
 * Empty since 2026-12-20: Joel asked for en-draft, ko-draft and tl-draft to be offered to everyone.
 */
export const draftTranslations: Translation[] = [];
