import { canonicalBooks } from "../../models/canon";
import {
  canonicalOsisReferences,
  KOREAN_SOURCE_EXTRAS,
  KOREAN_SOURCE_GAPS,
  OSIS_BOOKS,
  validateKoreanCorpus,
} from "./osis";
import type { OsisVerse } from "./osis";
import {
  KOREAN_ABSENCE_NOTES,
  KOREAN_APPROVED_SOURCE_OVERRIDES,
  KOREAN_CANONICAL_ABSENCES,
  KOREAN_REFERENCE_GAPS,
} from "../../models/translations/korean-canonical-crosswalk";
import type { KoreanSourceGap, KoreanSourceOverride } from "../../models/translations/korean-canonical-crosswalk";
import {
  KOREAN_SOURCE_COMMIT,
  KOREAN_SOURCE_SHA256,
  KOREAN_SOURCE_SIZE,
  KOREAN_TRANSLATION_ID,
} from "./korean-import";

export type { KoreanSourceGap, KoreanSourceOverride } from "../../models/translations/korean-canonical-crosswalk";

export type KoreanCanonicalCrosswalkManifest = {
  schemaVersion: 1;
  translation: string;
  source: {
    file: string;
    url: string;
    revision: string;
    sha256: string;
    sizeBytes: number;
  };
  canonicalInventory: {
    source: string;
    file: string;
    url: string;
    revision: string;
    sha256: string;
    books: number;
    chapters: number;
    references: number;
  };
  defaultMapping: "exact-reference-identity-unless-overridden";
  sourceOverrides: KoreanSourceOverride[];
  sourceReferenceGaps: KoreanSourceGap[];
  canonicalAbsences: string[];
  absenceNotes: { canonicalRef: string; kind: "absence_note"; text: string; evidence: string }[];
};

/** Private alias keeps the exact validation rule anchored to the shared frozen allowlist. */
const APPROVED_SOURCE_OVERRIDES = KOREAN_APPROVED_SOURCE_OVERRIDES;

/**
 * Korean-to-canonical reference crosswalk for the pinned Korean Revised Version.
 * Scripture text is intentionally not copied into this manifest; rows resolve to the original
 * parsed OSIS source object, retaining its reference and text exactly.
 */
export const KOREAN_CANONICAL_CROSSWALK: KoreanCanonicalCrosswalkManifest = {
  schemaVersion: 1,
  translation: KOREAN_TRANSLATION_ID,
  source: {
    file: "kor-korean.osis.xml",
    url: "https://raw.githubusercontent.com/seven1m/open-bibles/68b2745a4373/kor-korean.osis.xml",
    revision: KOREAN_SOURCE_COMMIT,
    sha256: KOREAN_SOURCE_SHA256,
    sizeBytes: KOREAN_SOURCE_SIZE,
  },
  canonicalInventory: {
    source: "seven1m/open-bibles",
    file: "eng-kjv.osis.xml",
    url: "https://raw.githubusercontent.com/seven1m/open-bibles/68b2745a4373/eng-kjv.osis.xml",
    revision: "68b2745a4373",
    sha256: "eeeae647fc28360ce47f9c0d5cc3b397b7fdd9913fe53dc9f44eb6deee50e253",
    books: 66,
    chapters: 1189,
    references: 31102,
  },
  defaultMapping: "exact-reference-identity-unless-overridden",
  sourceOverrides: APPROVED_SOURCE_OVERRIDES.map(override => ({
    ...override,
    canonicalRefs: [...override.canonicalRefs],
  })),
  sourceReferenceGaps: KOREAN_REFERENCE_GAPS.map(gap => ({ ...gap })),
  canonicalAbsences: [...KOREAN_CANONICAL_ABSENCES],
  absenceNotes: KOREAN_ABSENCE_NOTES.map(note => ({ ...note })),
};

export type KoreanCrosswalkSourceRow = {
  sourceRef: string;
  canonicalRefs: string[];
  /** Original parsed source row; its text and native reference are not rewritten. */
  source: OsisVerse;
};

export type KoreanCrosswalkReport = {
  sourceRows: KoreanCrosswalkSourceRow[];
  canonicalToSourceRefs: Record<string, string[]>;
  canonicalAbsences: string[];
  sourceReferenceGaps: KoreanSourceGap[];
  sourceOnlyReferences: string[];
  books: number;
  chapters: number;
  sourceVerses: number;
  mappedCanonicalReferences: number;
};

const osisByBookId = new Map(OSIS_BOOKS.map(book => [book.id, book.osis]));
const refId = (book: string, chapter: number, verse: number) => `${book}.${chapter}.${verse}`;

function sourceRefId(row: Pick<OsisVerse, "book" | "chapter" | "verse">): string {
  const osis = osisByBookId.get(row.book);
  if (!osis) throw new Error(`${row.book} ${row.chapter}:${row.verse}: unknown OSIS book`);
  return refId(osis, row.chapter, row.verse);
}

function referenceIdSet(): Set<string> {
  return new Set(canonicalOsisReferences().map(reference => {
    const osis = osisByBookId.get(reference.book);
    if (!osis) throw new Error(`${reference.book}: missing OSIS book mapping`);
    return refId(osis, reference.chapter, reference.verse);
  }));
}

function gapIdsFromAdmission(): Set<string> {
  return new Set(KOREAN_SOURCE_GAPS.map(gap => sourceRefId(gap)));
}

function extraIdsFromAdmission(): Set<string> {
  return new Set(KOREAN_SOURCE_EXTRAS.map(extra => sourceRefId(extra)));
}

function sameSet(left: Set<string>, right: Set<string>): boolean {
  return left.size === right.size && [...left].every(value => right.has(value));
}

function matchesApprovedOverrides(overrides: KoreanSourceOverride[]): boolean {
  if (overrides.length !== APPROVED_SOURCE_OVERRIDES.length) return false;
  const bySourceRef = new Map(overrides.map(override => [override.sourceRef, override]));
  if (bySourceRef.size !== overrides.length) return false;
  return APPROVED_SOURCE_OVERRIDES.every(approved => {
    const actual = bySourceRef.get(approved.sourceRef);
    return actual !== undefined &&
      actual.reason === approved.reason &&
      actual.canonicalRefs.length === approved.canonicalRefs.length &&
      actual.canonicalRefs.every((reference, index) => reference === approved.canonicalRefs[index]);
  });
}

/** Expands and validates the complete source-to-canonical crosswalk for an admitted KRV corpus. */
export function validateKoreanCrosswalk(
  verses: readonly OsisVerse[],
  manifest: KoreanCanonicalCrosswalkManifest = KOREAN_CANONICAL_CROSSWALK,
): KoreanCrosswalkReport {
  const problems: string[] = [];
  const admission = validateKoreanCorpus([...verses]);
  if (admission.problems.length > 0) {
    problems.push(...admission.problems.map(problem => `source admission: ${problem}`));
  }

  if (manifest.schemaVersion !== 1) problems.push(`unsupported crosswalk schema version ${manifest.schemaVersion}`);
  if (manifest.translation !== KOREAN_TRANSLATION_ID) problems.push("crosswalk translation does not match pinned KRV source");
  if (manifest.source.revision !== KOREAN_SOURCE_COMMIT) problems.push("crosswalk source revision does not match pinned KRV source");
  if (manifest.source.sha256 !== KOREAN_SOURCE_SHA256) problems.push("crosswalk source SHA-256 does not match pinned KRV source");
  if (manifest.source.sizeBytes !== KOREAN_SOURCE_SIZE) problems.push("crosswalk source size does not match pinned KRV source");
  if (manifest.source.file !== "kor-korean.osis.xml" ||
      manifest.source.url !== "https://raw.githubusercontent.com/seven1m/open-bibles/68b2745a4373/kor-korean.osis.xml") {
    problems.push("crosswalk source file or URL does not match the pinned KRV source");
  }
  if (manifest.defaultMapping !== "exact-reference-identity-unless-overridden") {
    problems.push("crosswalk default mapping rule is unsupported");
  }
  if (!matchesApprovedOverrides(manifest.sourceOverrides)) {
    problems.push("source overrides do not match the exact approved KRV override set");
  }

  const canonicalRefs = referenceIdSet();
  const sourceRefs = new Set<string>();
  const sourceOnlyReferences = new Set<string>();
  for (const row of verses) {
    const id = sourceRefId(row);
    if (sourceRefs.has(id)) problems.push(`${id}: duplicate source row in crosswalk input`);
    sourceRefs.add(id);
    if (!canonicalRefs.has(id)) sourceOnlyReferences.add(id);
  }

  const actualGaps = new Set([...canonicalRefs].filter(reference => !sourceRefs.has(reference)));
  const manifestGaps = new Map<string, KoreanSourceGap>();
  for (const gap of manifest.sourceReferenceGaps) {
    if (manifestGaps.has(gap.sourceRef)) problems.push(`${gap.sourceRef}: duplicate source-gap disposition`);
    manifestGaps.set(gap.sourceRef, gap);
  }
  if (!sameSet(actualGaps, new Set(manifestGaps.keys()))) {
    problems.push("crosswalk source-reference gaps do not exactly match the admitted source gaps");
  }
  if (!sameSet(actualGaps, gapIdsFromAdmission())) {
    problems.push("admitted source gaps differ from the audited 18-reference inventory");
  }

  const expectedExtras = extraIdsFromAdmission();
  if (!sameSet(sourceOnlyReferences, expectedExtras)) {
    problems.push("crosswalk source-only references do not exactly match the audited extra-reference inventory");
  }

  const overrides = new Map<string, KoreanSourceOverride>();
  for (const override of manifest.sourceOverrides) {
    if (overrides.has(override.sourceRef)) problems.push(`${override.sourceRef}: duplicate explicit source override`);
    overrides.set(override.sourceRef, override);
    if (!sourceRefs.has(override.sourceRef)) problems.push(`${override.sourceRef}: override has no source row`);
    if (!override.reason.trim()) problems.push(`${override.sourceRef}: override is missing its rationale`);
    if (override.canonicalRefs.length === 0) problems.push(`${override.sourceRef}: override has no canonical target`);
    if (new Set(override.canonicalRefs).size !== override.canonicalRefs.length) {
      problems.push(`${override.sourceRef}: override repeats a canonical target`);
    }
    for (const target of override.canonicalRefs) {
      if (!canonicalRefs.has(target)) problems.push(`${override.sourceRef}: invalid canonical target ${target}`);
    }
  }

  const sourceRows: KoreanCrosswalkSourceRow[] = [];
  const canonicalToSourceRefs: Record<string, string[]> = {};
  for (const reference of canonicalRefs) canonicalToSourceRefs[reference] = [];
  for (const row of verses) {
    const sourceRef = sourceRefId(row);
    const override = overrides.get(sourceRef);
    // An override replaces identity; no implicit identity target is appended to it.
    const targets = override ? [...override.canonicalRefs] : canonicalRefs.has(sourceRef) ? [sourceRef] : [];
    if (targets.length === 0) {
      problems.push(`${sourceRef}: source row has no explicit or identity mapping`);
      continue;
    }
    sourceRows.push({ sourceRef, canonicalRefs: targets, source: row });
    for (const target of targets) {
      if (canonicalToSourceRefs[target]) canonicalToSourceRefs[target].push(sourceRef);
    }
  }

  const canonicalAbsences = new Set(manifest.canonicalAbsences);
  if (canonicalAbsences.size !== manifest.canonicalAbsences.length) {
    problems.push("canonical absence list contains duplicate references");
  }
  for (const absent of canonicalAbsences) {
    if (!canonicalRefs.has(absent)) problems.push(`${absent}: invalid canonical absence reference`);
    if (canonicalToSourceRefs[absent]?.length) problems.push(`${absent}: canonical absence also has a source mapping`);
  }

  const expectedAbsentGaps = new Set(
    [...manifestGaps.values()]
      .filter((gap): gap is Extract<KoreanSourceGap, { disposition: "intentionally_absent" }> =>
        gap.disposition === "intentionally_absent")
      .map(gap => gap.sourceRef),
  );
  if (!sameSet(canonicalAbsences, expectedAbsentGaps)) {
    problems.push("canonical absences do not exactly match the 11 intentionally absent source gaps");
  }

  for (const gap of manifestGaps.values()) {
    if (gap.disposition === "represented_by_source_row") {
      const row = sourceRows.find(sourceRow => sourceRow.sourceRef === gap.representedBySourceRef);
      if (!row) problems.push(`${gap.sourceRef}: represented-by source row ${gap.representedBySourceRef} is missing`);
      else if (!row.canonicalRefs.includes(gap.sourceRef)) {
        problems.push(`${gap.sourceRef}: represented-by source row does not map to the missing canonical reference`);
      }
    } else if (gap.disposition === "intentionally_absent") {
      if (!canonicalAbsences.has(gap.sourceRef)) problems.push(`${gap.sourceRef}: intentional absence is not listed as a canonical absence`);
    } else {
      problems.push("source gap has an unsupported disposition");
    }
  }

  const coveredCanonicalRefs = new Set(
    Object.entries(canonicalToSourceRefs).filter(([, sources]) => sources.length > 0).map(([target]) => target),
  );
  for (const reference of canonicalRefs) {
    if (!coveredCanonicalRefs.has(reference) && !canonicalAbsences.has(reference)) {
      problems.push(`${reference}: canonical reference has neither a source mapping nor an absence disposition`);
    }
  }
  for (const reference of canonicalAbsences) {
    if (coveredCanonicalRefs.has(reference)) problems.push(`${reference}: absent canonical reference is unexpectedly covered`);
  }

  const expectedNoteRefs = new Set(["Luke.23.17"]);
  const actualNoteRefs = new Set<string>();
  for (const note of manifest.absenceNotes) {
    if (actualNoteRefs.has(note.canonicalRef)) problems.push(`${note.canonicalRef}: duplicate absence note`);
    actualNoteRefs.add(note.canonicalRef);
    if (note.kind !== "absence_note") problems.push(`${note.canonicalRef}: absence annotation has an invalid kind`);
    if (!canonicalAbsences.has(note.canonicalRef)) problems.push(`${note.canonicalRef}: absence note is not an absent canonical reference`);
    if (note.text !== "\uC5C6\uC74C") problems.push(`${note.canonicalRef}: absence note text must be the approved Korean marker`);
    if (!note.evidence.trim()) problems.push(`${note.canonicalRef}: absence note is missing evidence provenance`);
  }
  if (!sameSet(actualNoteRefs, expectedNoteRefs)) problems.push("absence notes must contain only the documented Luke 23:17 note");

  if (manifest.canonicalInventory.revision !== "68b2745a4373" ||
      manifest.canonicalInventory.sha256 !== "eeeae647fc28360ce47f9c0d5cc3b397b7fdd9913fe53dc9f44eb6deee50e253") {
    problems.push("canonical inventory provenance does not match the pinned KJV OSIS inventory");
  }
  if (manifest.canonicalInventory.source !== "seven1m/open-bibles" ||
      manifest.canonicalInventory.file !== "eng-kjv.osis.xml" ||
      manifest.canonicalInventory.url !== "https://raw.githubusercontent.com/seven1m/open-bibles/68b2745a4373/eng-kjv.osis.xml") {
    problems.push("canonical inventory file or URL does not match the pinned KJV OSIS source");
  }
  if (manifest.canonicalInventory.books !== canonicalBooks.length ||
      manifest.canonicalInventory.chapters !== 1189 ||
      manifest.canonicalInventory.references !== canonicalRefs.size) {
    problems.push("canonical inventory totals do not match the checked canonical reference set");
  }

  if (problems.length > 0) throw new Error(`Invalid Korean canonical crosswalk:\n${problems.join("\n")}`);

  const chapters = new Set(verses.map(row => `${row.book}.${row.chapter}`));
  const mappedCanonicalReferences = [...coveredCanonicalRefs].length;
  return {
    sourceRows,
    canonicalToSourceRefs,
    canonicalAbsences: [...canonicalAbsences],
    sourceReferenceGaps: manifest.sourceReferenceGaps.map(gap => ({ ...gap })),
    sourceOnlyReferences: [...sourceOnlyReferences],
    books: new Set(verses.map(row => row.book)).size,
    chapters: chapters.size,
    sourceVerses: verses.length,
    mappedCanonicalReferences,
  };
}

export function koreanSourceRefId(row: OsisVerse): string {
  return sourceRefId(row);
}
