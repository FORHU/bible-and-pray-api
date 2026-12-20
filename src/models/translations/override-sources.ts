import enDraft from "./en-draft";
import koDraft from "./ko-draft";

/**
 * Seeded translations that are not listed on their own: their seeded chapters override the text
 * of a published translation (see seeded-overrides.ts), so readers reach them through en-asv and
 * kor-korean. They are not in `/versions` and have no route of their own; voice-overs, circles,
 * reading history and offline downloads use the published translation they override. They are
 * kept here so the seeder and the chapter reader can find them.
 */
export const overrideSources = [enDraft, koDraft];
