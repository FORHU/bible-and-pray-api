/**
 * Published translations whose chapters are served from one of our seeded translations wherever it
 * has that chapter, and from their own source everywhere else (Joel, 2026-12-20: "the one we
 * seeded, english, tagalo, korean"). The app shows one English and one Korean entry; our seeded
 * text overrides the provider's text inside them. Tagalog has no published translation, so
 * tl-draft is listed under Tagalog itself (see tl-draft.ts).
 */
export const seededOverrides: Readonly<Record<string, string>> = {
  "en-asv": "en-draft",
  "kor-korean": "ko-draft",
};

/** Added to an overridden translation's credit line, since some of its chapters are not its own text. */
export const seededOverrideCredit = "Some chapters show our own new translation from the Hebrew and Greek instead, not yet reviewed.";
