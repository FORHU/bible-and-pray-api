export type OccbtCanonicalReference = Readonly<{ book: string; chapter: number; verse: number }>;

export type OccbtApprovedOverride = Readonly<{
  sourceReference: string;
  canonicalReferences: readonly OccbtCanonicalReference[];
  reason: string;
}>;

export const OCCBT_CROSSWALK_POLICY = Object.freeze({
  ordinaryVerse: "A single numeric source label maps to the matching canonical reference when one exists.",
  rangeVerse: "Expand a numeric source range into inclusive canonical mapping edges while retaining one intact original source row and its exact text.",
  sourceOnly: "Keep any text-bearing row without an approved canonical target available through native source-based reading.",
});

/** Edition-specific source-to-canonical mappings approved for cmncbt Traditional. */
export const OCCBT_APPROVED_OVERRIDES: readonly OccbtApprovedOverride[] = Object.freeze([
  Object.freeze({
    sourceReference: "3JN.1.15",
    canonicalReferences: Object.freeze([Object.freeze({ book: "3john", chapter: 1, verse: 14 })]),
    reason: "The approved edition-specific crosswalk assigns source 3 John 1:15 to canonical 3 John 1:14 while retaining it as a separate source row.",
  }),
  Object.freeze({
    sourceReference: "REV.12.18",
    canonicalReferences: Object.freeze([Object.freeze({ book: "revelation", chapter: 13, verse: 1 })]),
    reason: "The approved textual-reading and verse-boundary crosswalk assigns source Revelation 12:18 to canonical Revelation 13:1 while retaining the source row separately.",
  }),
]);
