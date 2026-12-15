import koreanTranslation from "./kor-korean";

export type KoreanSourceOverride = {
  sourceRef: string;
  canonicalRefs: string[];
  reason: string;
};

export type KoreanSourceGap =
  | { sourceRef: string; disposition: "represented_by_source_row"; representedBySourceRef: string }
  | { sourceRef: string; disposition: "intentionally_absent" };

export type KoreanAbsenceNote = {
  canonicalRef: string;
  kind: "absence_note";
  text: string;
  evidence: string;
};

/** Frozen allowlist shared by admission validation and the runtime lookup index. */
export const KOREAN_APPROVED_SOURCE_OVERRIDES = Object.freeze([
  Object.freeze({ sourceRef: "Isa.30.1", canonicalRefs: Object.freeze(["Isa.30.1", "Isa.30.2"]), reason: "KRV combines canonical Isaiah 30:1–2 in one source verse." }),
  Object.freeze({ sourceRef: "Isa.48.1", canonicalRefs: Object.freeze(["Isa.48.1", "Isa.48.2"]), reason: "KRV combines canonical Isaiah 48:1–2 in one source verse." }),
  Object.freeze({ sourceRef: "Jer.21.1", canonicalRefs: Object.freeze(["Jer.21.1", "Jer.21.2"]), reason: "KRV combines canonical Jeremiah 21:1–2 in one source verse." }),
  Object.freeze({ sourceRef: "Ezek.24.4", canonicalRefs: Object.freeze(["Ezek.24.4", "Ezek.24.5"]), reason: "KRV combines canonical Ezekiel 24:4–5 in one source verse." }),
  Object.freeze({ sourceRef: "Acts.15.25", canonicalRefs: Object.freeze(["Acts.15.25", "Acts.15.26"]), reason: "KRV combines canonical Acts 15:25–26 in one source verse." }),
  Object.freeze({ sourceRef: "Rom.9.1", canonicalRefs: Object.freeze(["Rom.9.1", "Rom.9.2"]), reason: "KRV combines canonical Romans 9:1–2 in one source verse." }),
  Object.freeze({ sourceRef: "2Cor.13.11", canonicalRefs: Object.freeze(["2Cor.13.11", "2Cor.13.12"]), reason: "One KRV source verse covers canonical 2 Corinthians 13:11–12." }),
  Object.freeze({ sourceRef: "2Cor.13.12", canonicalRefs: Object.freeze(["2Cor.13.13"]), reason: "KRV 2 Corinthians 13:12 corresponds to canonical 13:13." }),
  Object.freeze({ sourceRef: "2Cor.13.13", canonicalRefs: Object.freeze(["2Cor.13.14"]), reason: "KRV 2 Corinthians 13:13 corresponds to canonical 13:14." }),
  Object.freeze({ sourceRef: "3John.1.15", canonicalRefs: Object.freeze(["3John.1.14"]), reason: "The separate KRV source row is the second portion of canonical 3 John 1:14." }),
]);

/** Raw reference-set gaps. These describe numbering and omissions, never source text. */
export const KOREAN_REFERENCE_GAPS: readonly KoreanSourceGap[] = Object.freeze([
  Object.freeze({ sourceRef: "Isa.30.2", disposition: "represented_by_source_row", representedBySourceRef: "Isa.30.1" }),
  Object.freeze({ sourceRef: "Isa.48.2", disposition: "represented_by_source_row", representedBySourceRef: "Isa.48.1" }),
  Object.freeze({ sourceRef: "Jer.21.2", disposition: "represented_by_source_row", representedBySourceRef: "Jer.21.1" }),
  Object.freeze({ sourceRef: "Ezek.24.5", disposition: "represented_by_source_row", representedBySourceRef: "Ezek.24.4" }),
  Object.freeze({ sourceRef: "Acts.15.26", disposition: "represented_by_source_row", representedBySourceRef: "Acts.15.25" }),
  Object.freeze({ sourceRef: "Rom.9.2", disposition: "represented_by_source_row", representedBySourceRef: "Rom.9.1" }),
  Object.freeze({ sourceRef: "2Cor.13.14", disposition: "represented_by_source_row", representedBySourceRef: "2Cor.13.13" }),
  Object.freeze({ sourceRef: "Matt.18.11", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Mark.9.44", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Mark.9.46", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Mark.11.26", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Mark.15.28", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Luke.17.36", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Luke.23.17", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Acts.8.37", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Acts.15.34", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Acts.28.29", disposition: "intentionally_absent" }),
  Object.freeze({ sourceRef: "Rom.16.24", disposition: "intentionally_absent" }),
]);

export const KOREAN_CANONICAL_ABSENCES: readonly string[] = Object.freeze([
  "Matt.18.11", "Mark.9.44", "Mark.9.46", "Mark.11.26", "Mark.15.28", "Luke.17.36",
  "Luke.23.17", "Acts.8.37", "Acts.15.34", "Acts.28.29", "Rom.16.24",
]);

export const KOREAN_ABSENCE_NOTES: readonly KoreanAbsenceNote[] = Object.freeze([
  Object.freeze({
    canonicalRef: "Luke.23.17",
    kind: "absence_note",
    text: "\uC5C6\uC74C",
    evidence: "YouVersion KRV edition 88, Luke 23:17 displays 17(없음). This is an editorial absence note, not source verse text.",
  }),
]);

export type KoreanReference = Readonly<{ book: string; chapter: number; verse: number }>;

/** Structural source row accepted here; no admission/parser types are imported at runtime. */
export type KoreanSourceVerse = {
  book: string;
  chapter: number;
  verse: number;
  text: string;
};

export type KoreanIndexedSourceRow<T extends KoreanSourceVerse> = {
  sourceRef: KoreanReference;
  canonicalRefs: readonly KoreanReference[];
  /** The exact original input object, including its native reference and text. */
  source: T;
};

export type KoreanIndexedSourceGap =
  | { sourceRef: KoreanReference; disposition: "represented_by_source_row"; representedBySourceRef: KoreanReference }
  | { sourceRef: KoreanReference; disposition: "intentionally_absent" };

export type KoreanIndexedAbsenceNote = Omit<KoreanAbsenceNote, "canonicalRef"> & {
  canonicalRef: KoreanReference;
};

export type KoreanCanonicalCrosswalkIndex<T extends KoreanSourceVerse> = {
  readonly sourceRows: readonly KoreanIndexedSourceRow<T>[];
  readonly sourceReferenceGaps: readonly KoreanIndexedSourceGap[];
  readonly canonicalAbsences: readonly KoreanReference[];
  readonly sourceVerseCount: number;
  readonly mappedCanonicalReferenceCount: number;
  sourceToCanonical(sourceRef: KoreanReference): readonly KoreanReference[] | undefined;
  canonicalToSources(canonicalRef: KoreanReference): readonly KoreanIndexedSourceRow<T>[];
  sourceRow(sourceRef: KoreanReference): T | undefined;
  sourceReferenceGap(reference: KoreanReference): KoreanIndexedSourceGap | undefined;
  canonicalAbsence(reference: KoreanReference): boolean;
  absenceNote(reference: KoreanReference): KoreanIndexedAbsenceNote | undefined;
};

const osisByBookId = new Map(koreanTranslation.books.map(book => [book.id, book.folder]));
const bookIdByOsis = new Map(koreanTranslation.books.map(book => [book.folder, book.id]));
const overridesBySourceRef = new Map<string, (typeof KOREAN_APPROVED_SOURCE_OVERRIDES)[number]>(
  KOREAN_APPROVED_SOURCE_OVERRIDES.map(override => [override.sourceRef, override]),
);

function key(reference: KoreanReference): string {
  return `${reference.book}.${reference.chapter}.${reference.verse}`;
}

function referenceFromOsis(value: string): KoreanReference {
  const match = /^([^.]+)\.([1-9]\d*)\.([1-9]\d*)$/.exec(value);
  const book = match && bookIdByOsis.get(match[1]);
  if (!match || !book) throw new Error(`Unknown KRV crosswalk reference ${value}`);
  return { book, chapter: Number(match[2]), verse: Number(match[3]) };
}

function osisReference(reference: KoreanReference): string {
  const osisBook = osisByBookId.get(reference.book);
  if (!osisBook || !Number.isSafeInteger(reference.chapter) || reference.chapter < 1 ||
      !Number.isSafeInteger(reference.verse) || reference.verse < 1) {
    throw new Error(`Invalid KRV source reference ${key(reference)}`);
  }
  return `${osisBook}.${reference.chapter}.${reference.verse}`;
}

/**
 * Builds the bidirectional KRV reference index in one pass over an already admitted source corpus.
 * Lookup methods then use prebuilt maps; this module does not parse or validate OSIS documents.
 */
export function createKoreanCanonicalCrosswalkIndex<T extends KoreanSourceVerse>(
  sourceVerses: readonly T[],
): KoreanCanonicalCrosswalkIndex<T> {
  const sourceToCanonical = new Map<string, readonly KoreanReference[]>();
  const sourceByRef = new Map<string, T>();
  const canonicalToSources = new Map<string, KoreanIndexedSourceRow<T>[]>();
  const indexedRows: KoreanIndexedSourceRow<T>[] = [];

  for (const source of sourceVerses) {
    const sourceRef: KoreanReference = { book: source.book, chapter: source.chapter, verse: source.verse };
    const sourceKey = key(sourceRef);
    if (sourceByRef.has(sourceKey)) throw new Error(`${sourceKey}: duplicate KRV source row`);
    const sourceOsisRef = osisReference(sourceRef);
    const override = overridesBySourceRef.get(sourceOsisRef);
    const canonicalRefs = Object.freeze((override?.canonicalRefs ?? [sourceOsisRef]).map(referenceFromOsis));
    const indexed: KoreanIndexedSourceRow<T> = Object.freeze({ sourceRef, canonicalRefs, source });

    sourceByRef.set(sourceKey, source);
    sourceToCanonical.set(sourceKey, canonicalRefs);
    indexedRows.push(indexed);
    for (const canonicalRef of canonicalRefs) {
      const canonicalKey = key(canonicalRef);
      const rows = canonicalToSources.get(canonicalKey) ?? [];
      rows.push(indexed);
      canonicalToSources.set(canonicalKey, rows);
    }
  }

  const immutableCanonicalToSources = new Map(
    [...canonicalToSources].map(([reference, rows]) => [reference, Object.freeze(rows)] as const),
  );
  const gaps: readonly KoreanIndexedSourceGap[] = Object.freeze(KOREAN_REFERENCE_GAPS.map((gap): KoreanIndexedSourceGap => {
    if (gap.disposition === "represented_by_source_row") {
      return Object.freeze({
        sourceRef: referenceFromOsis(gap.sourceRef),
        disposition: gap.disposition,
        representedBySourceRef: referenceFromOsis(gap.representedBySourceRef),
      });
    }
    return Object.freeze({ sourceRef: referenceFromOsis(gap.sourceRef), disposition: gap.disposition });
  }));
  const absenceRefs = Object.freeze(KOREAN_CANONICAL_ABSENCES.map(referenceFromOsis));
  const absenceNotes = Object.freeze(KOREAN_ABSENCE_NOTES.map(note => Object.freeze({
    ...note,
    canonicalRef: referenceFromOsis(note.canonicalRef),
  })));
  const gapByRef = new Map(gaps.map(gap => [key(gap.sourceRef), gap]));
  const absenceNoteByRef = new Map(absenceNotes.map(note => [key(note.canonicalRef), note]));
  const absenceKeys = new Set(absenceRefs.map(key));
  const emptySourceRows: readonly KoreanIndexedSourceRow<T>[] = Object.freeze([]);

  return Object.freeze({
    sourceRows: Object.freeze(indexedRows),
    sourceReferenceGaps: gaps,
    canonicalAbsences: absenceRefs,
    sourceVerseCount: indexedRows.length,
    mappedCanonicalReferenceCount: immutableCanonicalToSources.size,
    sourceToCanonical: (sourceRef: KoreanReference) => sourceToCanonical.get(key(sourceRef)),
    canonicalToSources: (canonicalRef: KoreanReference) => immutableCanonicalToSources.get(key(canonicalRef)) ?? emptySourceRows,
    sourceRow: (sourceRef: KoreanReference) => sourceByRef.get(key(sourceRef)),
    sourceReferenceGap: (reference: KoreanReference) => gapByRef.get(key(reference)),
    canonicalAbsence: (reference: KoreanReference) => absenceKeys.has(key(reference)),
    absenceNote: (reference: KoreanReference) => absenceNoteByRef.get(key(reference)),
  });
}

export function koreanReferenceKey(reference: KoreanReference): string {
  return key(reference);
}
