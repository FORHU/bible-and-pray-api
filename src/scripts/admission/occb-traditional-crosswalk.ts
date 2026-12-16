import { canonicalBooks } from "../../models/canon";
import {
  assertVerifiedOccbtTraditionalCorpus,
  canonicalMaxVerse,
  OCCBT_EXPECTED_EXPANDED_LABELS,
  OCCBT_EXPECTED_RANGE_ROWS,
  OCCBT_EXPECTED_SOURCE_ROWS,
} from "./occb-traditional-import";
import type { OccbtRawSourceRow, VerifiedOccbtTraditionalCorpus } from "./occb-traditional-import";
import { OCCBT_APPROVED_OVERRIDES, OCCBT_CROSSWALK_POLICY } from "./occb-traditional-crosswalk-manifest";
import type { OccbtApprovedOverride, OccbtCanonicalReference } from "./occb-traditional-crosswalk-manifest";

export type OccbtSourceRow = OccbtRawSourceRow & Readonly<{
  canonicalReferences: readonly OccbtCanonicalReference[];
  mappingStatus: "mapped" | "source_only";
  mappingRationale: string;
}>;

export type OccbtTraditionalCrosswalkIndex = Readonly<{
  sourceRows: readonly OccbtSourceRow[];
  rangeRows: readonly OccbtSourceRow[];
  sourceOnlyRows: readonly OccbtSourceRow[];
  expandedMappingEdgeCount: number;
  mappedCanonicalReferenceCount: number;
  sourceToCanonical(sourceReference: string): readonly OccbtCanonicalReference[];
  canonicalToSource(reference: OccbtCanonicalReference): readonly OccbtSourceRow[];
  sourceChapterRows(book: string, chapter: number): readonly OccbtSourceRow[];
}>;

const APPROVED_OVERRIDE_SNAPSHOT: readonly OccbtApprovedOverride[] = Object.freeze([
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

function referenceKey(reference: OccbtCanonicalReference): string {
  return `${reference.book}.${reference.chapter}.${reference.verse}`;
}

function cloneOverride(override: OccbtApprovedOverride): unknown {
  return {
    sourceReference: override.sourceReference,
    canonicalReferences: override.canonicalReferences.map(reference => ({
      book: reference.book,
      chapter: reference.chapter,
      verse: reference.verse,
    })),
    reason: override.reason,
  };
}

/** Reject any drift in the approved exception source IDs, targets, reasons, or their order. */
export function assertOccbtTraditionalOverridesApproved(
  overrides: readonly OccbtApprovedOverride[],
): void {
  const actual = overrides.map(cloneOverride);
  const expected = APPROVED_OVERRIDE_SNAPSHOT.map(cloneOverride);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error("OCCB Traditional crosswalk overrides differ from the approved exact mapping set.");
  }
}

function canonicalInventory(): Map<string, OccbtCanonicalReference> {
  const references = new Map<string, OccbtCanonicalReference>();
  for (const book of canonicalBooks) {
    for (let chapter = 1; chapter <= book.chapters; chapter++) {
      const maxVerse = canonicalMaxVerse(book.id, chapter);
      if (!maxVerse) throw new Error(`${book.name} ${chapter}: canonical verse inventory is missing.`);
      for (let verse = 1; verse <= maxVerse; verse++) {
        const reference = Object.freeze({ book: book.id, chapter, verse });
        references.set(referenceKey(reference), reference);
      }
    }
  }
  if (references.size !== 31_102) {
    throw new Error(`Canonical inventory has ${references.size} references, expected 31102.`);
  }
  return references;
}

function rangeTargets(row: OccbtRawSourceRow, maxVerse: number): OccbtCanonicalReference[] | undefined {
  const range = /^(\d+)-(\d+)$/.exec(row.sourceReference.label);
  if (!range) return undefined;
  const first = Number(range[1]);
  const last = Number(range[2]);
  if (first < 1 || last < first || last > maxVerse) return [];
  return Array.from({ length: last - first + 1 }, (_, offset) => Object.freeze({
    book: row.sourceReference.book,
    chapter: row.sourceReference.chapter,
    verse: first + offset,
  }));
}

function resolveRow(
  row: OccbtRawSourceRow,
  overrides: ReadonlyMap<string, OccbtApprovedOverride>,
  inventory: ReadonlyMap<string, OccbtCanonicalReference>,
): OccbtSourceRow {
  const override = overrides.get(row.sourceReference.key);
  let canonicalReferences: readonly OccbtCanonicalReference[];
  let mappingRationale: string;

  if (override) {
    canonicalReferences = override.canonicalReferences;
    mappingRationale = override.reason;
  } else {
    const maxVerse = canonicalMaxVerse(row.sourceReference.book, row.sourceReference.chapter);
    const rangeReferences = maxVerse === undefined ? undefined : rangeTargets(row, maxVerse);
    if (rangeReferences !== undefined) {
      canonicalReferences = rangeReferences;
      mappingRationale = OCCBT_CROSSWALK_POLICY.rangeVerse;
    } else {
      const verse = /^(\d+)$/.exec(row.sourceReference.label);
      const target = verse && maxVerse !== undefined && Number(verse[1]) <= maxVerse
        ? inventory.get(`${row.sourceReference.book}.${row.sourceReference.chapter}.${Number(verse[1])}`)
        : undefined;
      canonicalReferences = target ? [target] : [];
      mappingRationale = target
        ? OCCBT_CROSSWALK_POLICY.ordinaryVerse
        : OCCBT_CROSSWALK_POLICY.sourceOnly;
    }
  }

  const uniqueTargets = new Set(canonicalReferences.map(referenceKey));
  if (uniqueTargets.size !== canonicalReferences.length) {
    throw new Error(`${row.sourceReference.key}: duplicate canonical target in one source-row mapping.`);
  }
  for (const reference of canonicalReferences) {
    if (!inventory.has(referenceKey(reference))) {
      throw new Error(`${row.sourceReference.key}: invalid canonical target ${referenceKey(reference)}.`);
    }
  }

  return Object.freeze({
    ...row,
    canonicalReferences: Object.freeze([...canonicalReferences]),
    mappingStatus: canonicalReferences.length > 0 ? "mapped" : "source_only",
    mappingRationale,
  });
}

/**
 * Builds both admission lookup directions while preserving every source row object payload and
 * original encounter order. No verse text is concatenated, split, sorted, or normalized.
 */
export function createOccbTraditionalCrosswalkIndex(
  input: VerifiedOccbtTraditionalCorpus | readonly OccbtRawSourceRow[],
): OccbtTraditionalCrosswalkIndex {
  const isVerifiedCorpus = !Array.isArray(input);
  let rawRows: readonly OccbtRawSourceRow[];
  if (isVerifiedCorpus) {
    assertVerifiedOccbtTraditionalCorpus(input as VerifiedOccbtTraditionalCorpus);
    rawRows = (input as VerifiedOccbtTraditionalCorpus).sourceRows;
  } else {
    rawRows = input as readonly OccbtRawSourceRow[];
  }
  assertOccbtTraditionalOverridesApproved(OCCBT_APPROVED_OVERRIDES);

  const inventory = canonicalInventory();
  const overrides = new Map(OCCBT_APPROVED_OVERRIDES.map(override => [override.sourceReference, override]));
  const seenIds = new Set<string>();
  const seenSourceRefs = new Set<string>();
  let previousOrder = 0;
  const sourceRows = rawRows.map(row => {
    if (seenIds.has(row.sourceRowId)) throw new Error(`${row.sourceRowId}: duplicate source row identity.`);
    if (seenSourceRefs.has(row.sourceReference.key)) throw new Error(`${row.sourceReference.key}: duplicate source reference.`);
    if (!Number.isSafeInteger(row.sourceOrder) || row.sourceOrder <= previousOrder) {
      throw new Error(`${row.sourceReference.key}: source order must be strictly increasing.`);
    }
    if (typeof row.text !== "string" || row.text.length === 0 || row.rawUsfm.indexOf(row.text) < 0) {
      throw new Error(`${row.sourceReference.key}: source row text is empty or not preserved in its raw USFM record.`);
    }
    seenIds.add(row.sourceRowId);
    seenSourceRefs.add(row.sourceReference.key);
    previousOrder = row.sourceOrder;
    return resolveRow(row, overrides, inventory);
  });

  const bySource = new Map(sourceRows.map(row => [row.sourceReference.key, row]));
  const byCanonical = new Map<string, OccbtSourceRow[]>();
  const byChapter = new Map<string, OccbtSourceRow[]>();
  const targetSet = new Set<string>();
  let expandedMappingEdgeCount = 0;
  for (const row of sourceRows) {
    const chapterKey = `${row.sourceReference.book}/${row.sourceReference.chapter}`;
    const chapterRows = byChapter.get(chapterKey) ?? [];
    chapterRows.push(row);
    byChapter.set(chapterKey, chapterRows);
    for (const reference of row.canonicalReferences) {
      const key = referenceKey(reference);
      const targetRows = byCanonical.get(key) ?? [];
      targetRows.push(row);
      byCanonical.set(key, targetRows);
      targetSet.add(key);
      expandedMappingEdgeCount++;
    }
  }

  const rangeRows = sourceRows.filter(row => row.isRange);
  const sourceOnlyRows = sourceRows.filter(row => row.mappingStatus === "source_only");
  if (isVerifiedCorpus) {
    const corpus = input as VerifiedOccbtTraditionalCorpus;
    if (sourceRows.length !== OCCBT_EXPECTED_SOURCE_ROWS || sourceRows.length !== corpus.report.sourceRows) {
      throw new Error(`Crosswalk has ${sourceRows.length} source rows, expected ${OCCBT_EXPECTED_SOURCE_ROWS}.`);
    }
    if (rangeRows.length !== OCCBT_EXPECTED_RANGE_ROWS || rangeRows.length !== corpus.report.rangeRows) {
      throw new Error(`Crosswalk has ${rangeRows.length} range rows, expected ${OCCBT_EXPECTED_RANGE_ROWS}.`);
    }
    if (expandedMappingEdgeCount !== OCCBT_EXPECTED_EXPANDED_LABELS ||
        expandedMappingEdgeCount !== corpus.report.expandedSourceLabels) {
      throw new Error(`Crosswalk has ${expandedMappingEdgeCount} mapping edges, expected ${OCCBT_EXPECTED_EXPANDED_LABELS}.`);
    }
    if (targetSet.size !== 31_102) throw new Error(`Crosswalk covers ${targetSet.size} canonical references, expected 31102.`);
    const missing = [...inventory.keys()].filter(key => !targetSet.has(key));
    if (missing.length > 0) throw new Error(`Crosswalk is missing canonical references: ${missing.slice(0, 10).join(", ")}.`);

    const aliases = [...byCanonical.entries()]
      .filter(([, rows]) => rows.length > 1)
      .map(([target, rows]) => [target, rows.map(row => row.sourceReference.key)] as const)
      .sort(([left], [right]) => left.localeCompare(right));
    const expectedAliases: [string, string[]][] = [
      ["3john.1.14", ["3JN.1.14", "3JN.1.15"]],
      ["revelation.13.1", ["REV.12.18", "REV.13.1"]],
    ];
    expectedAliases.sort(([left], [right]) => left.localeCompare(right));
    if (JSON.stringify(aliases) !== JSON.stringify(expectedAliases)) {
      throw new Error("OCCB Traditional crosswalk contains undocumented canonical aliases.");
    }
  }

  const frozenCanonical = new Map([...byCanonical].map(([key, rows]) => [key, Object.freeze([...rows])]));
  const frozenChapter = new Map([...byChapter].map(([key, rows]) => [key, Object.freeze([...rows])]));
  return Object.freeze({
    sourceRows: Object.freeze(sourceRows),
    rangeRows: Object.freeze(rangeRows),
    sourceOnlyRows: Object.freeze(sourceOnlyRows),
    expandedMappingEdgeCount,
    mappedCanonicalReferenceCount: targetSet.size,
    sourceToCanonical: (sourceReference: string) => bySource.get(sourceReference)?.canonicalReferences ?? Object.freeze([]),
    canonicalToSource: (reference: OccbtCanonicalReference) => frozenCanonical.get(referenceKey(reference)) ?? Object.freeze([]),
    sourceChapterRows: (book: string, chapter: number) => frozenChapter.get(`${book}/${chapter}`) ?? Object.freeze([]),
  });
}
