import fs from "fs";
import { expect } from "chai";
import { describe, it } from "mocha";
import {
  canonicalOsisReferences,
  KOREAN_SOURCE_EXTRAS,
  KOREAN_SOURCE_GAPS,
  parseOsis,
} from "../src/scripts/admission/osis";
import type { OsisVerse } from "../src/scripts/admission/osis";
import { verifyKoreanSource } from "../src/scripts/admission/korean-import";
import {
  createKoreanCanonicalCrosswalkIndex,
} from "../src/models/translations/korean-canonical-crosswalk";
import type { KoreanReference } from "../src/models/translations/korean-canonical-crosswalk";

const realSourcePath = process.env.KOREAN_OSIS_TEST_FILE;
const requiresRealSource = /^(1|true)$/i.test(process.env.CI ?? "") ||
  process.env.KOREAN_OSIS_REQUIRE_REAL_SOURCE === "1";
if (requiresRealSource && !realSourcePath) {
  throw new Error("KOREAN_OSIS_TEST_FILE is required for Korean release verification.");
}

const reference = (book: string, chapter: number, verse: number): KoreanReference => ({ book, chapter, verse });
const referenceKey = ({ book, chapter, verse }: KoreanReference) => `${book}.${chapter}.${verse}`;

function koreanCorpus(): OsisVerse[] {
  const gaps = new Set(KOREAN_SOURCE_GAPS.map(gap => `${gap.book} ${gap.chapter}:${gap.verse}`));
  const corpus = canonicalOsisReferences()
    .filter(row => !gaps.has(`${row.book} ${row.chapter}:${row.verse}`))
    .map(row => ({ ...row, text: `KRV ${row.book} ${row.chapter}:${row.verse}` }));
  for (const extra of KOREAN_SOURCE_EXTRAS) {
    corpus.push({ book: extra.book, chapter: extra.chapter, verse: extra.verse, text: `KRV ${extra.reference}` });
  }
  return corpus;
}

describe("Korean canonical crosswalk runtime index", () => {
  it("builds ordinary one-to-one mappings and preserves the original source row", () => {
    const corpus = koreanCorpus();
    const source = corpus.find(row => row.book === "genesis" && row.chapter === 1 && row.verse === 1)!;
    const index = createKoreanCanonicalCrosswalkIndex(corpus);
    const ref = reference("genesis", 1, 1);

    expect(index.sourceToCanonical(ref)).to.deep.equal([ref]);
    expect(index.canonicalToSources(ref).map(row => row.source)).to.deep.equal([source]);
    expect(index.sourceRow(ref)).to.equal(source);
  });

  it("resolves both directions for every approved combined and shifted mapping", () => {
    const index = createKoreanCanonicalCrosswalkIndex(koreanCorpus());
    const cases: { source: KoreanReference; canonical: KoreanReference[] }[] = [
      { source: reference("isaiah", 30, 1), canonical: [reference("isaiah", 30, 1), reference("isaiah", 30, 2)] },
      { source: reference("isaiah", 48, 1), canonical: [reference("isaiah", 48, 1), reference("isaiah", 48, 2)] },
      { source: reference("jeremiah", 21, 1), canonical: [reference("jeremiah", 21, 1), reference("jeremiah", 21, 2)] },
      { source: reference("ezekiel", 24, 4), canonical: [reference("ezekiel", 24, 4), reference("ezekiel", 24, 5)] },
      { source: reference("acts", 15, 25), canonical: [reference("acts", 15, 25), reference("acts", 15, 26)] },
      { source: reference("romans", 9, 1), canonical: [reference("romans", 9, 1), reference("romans", 9, 2)] },
      { source: reference("2corinthians", 13, 11), canonical: [reference("2corinthians", 13, 11), reference("2corinthians", 13, 12)] },
      { source: reference("2corinthians", 13, 12), canonical: [reference("2corinthians", 13, 13)] },
      { source: reference("2corinthians", 13, 13), canonical: [reference("2corinthians", 13, 14)] },
    ];

    for (const { source, canonical } of cases) {
      expect(index.sourceToCanonical(source), referenceKey(source)).to.deep.equal(canonical);
      for (const canonicalRef of canonical) {
        const rows = index.canonicalToSources(canonicalRef);
        expect(rows.map(row => row.sourceRef), referenceKey(canonicalRef)).to.deep.include(source);
        expect(rows.find(row => referenceKey(row.sourceRef) === referenceKey(source))?.canonicalRefs)
          .to.deep.equal(canonical);
      }
    }

    expect(index.canonicalToSources(reference("2corinthians", 13, 11)).map(row => row.sourceRef))
      .to.deep.equal([reference("2corinthians", 13, 11)]);
    expect(index.canonicalToSources(reference("2corinthians", 13, 12)).map(row => row.sourceRef))
      .to.deep.equal([reference("2corinthians", 13, 11)]);
    expect(index.canonicalToSources(reference("2corinthians", 13, 13)).map(row => row.sourceRef))
      .to.deep.equal([reference("2corinthians", 13, 12)]);
    expect(index.canonicalToSources(reference("2corinthians", 13, 14)).map(row => row.sourceRef))
      .to.deep.equal([reference("2corinthians", 13, 13)]);
  });

  it("classifies all 18 source-reference gaps without fabricating rows", () => {
    const index = createKoreanCanonicalCrosswalkIndex(koreanCorpus());
    const represented = [
      reference("isaiah", 30, 2), reference("isaiah", 48, 2), reference("jeremiah", 21, 2),
      reference("ezekiel", 24, 5), reference("acts", 15, 26), reference("romans", 9, 2),
      reference("2corinthians", 13, 14),
    ];
    const absent = [
      reference("matthew", 18, 11), reference("mark", 9, 44), reference("mark", 9, 46),
      reference("mark", 11, 26), reference("mark", 15, 28), reference("luke", 17, 36),
      reference("luke", 23, 17), reference("acts", 8, 37), reference("acts", 15, 34),
      reference("acts", 28, 29), reference("romans", 16, 24),
    ];

    expect(index.sourceReferenceGaps).to.have.length(18);
    expect(index.sourceReferenceGaps.filter(gap => gap.disposition === "represented_by_source_row").map(gap => gap.sourceRef))
      .to.deep.equal(represented);
    expect(index.sourceReferenceGaps.filter(gap => gap.disposition === "intentionally_absent").map(gap => gap.sourceRef))
      .to.deep.equal(absent);
    for (const gap of represented) {
      const disposition = index.sourceReferenceGap(gap)!;
      expect(disposition.disposition).to.equal("represented_by_source_row");
      if (disposition.disposition === "represented_by_source_row") {
        expect(index.sourceToCanonical(disposition.representedBySourceRef)).to.deep.include(gap);
        expect(index.canonicalToSources(gap).map(row => row.sourceRef)).to.deep.include(disposition.representedBySourceRef);
      }
      expect(index.sourceRow(gap)).to.equal(undefined);
    }
    for (const gap of absent) {
      expect(index.canonicalAbsence(gap)).to.equal(true);
      expect(index.canonicalToSources(gap)).to.deep.equal([]);
      expect(index.sourceRow(gap)).to.equal(undefined);
      expect(index.sourceToCanonical(gap)).to.equal(undefined);
    }
    expect(index.canonicalAbsences.map(referenceKey)).to.deep.equal(absent.map(referenceKey));
  });

  it("keeps Luke 23:17 absence metadata out of Scripture rows", () => {
    const index = createKoreanCanonicalCrosswalkIndex(koreanCorpus());
    const luke2317 = reference("luke", 23, 17);

    expect(index.sourceRow(luke2317)).to.equal(undefined);
    expect(index.canonicalToSources(luke2317)).to.deep.equal([]);
    expect(index.absenceNote(luke2317)).to.include({ kind: "absence_note", text: "\uC5C6\uC74C" });
    expect(index.sourceRows.some(row => row.sourceRef.book === "luke" && row.sourceRef.chapter === 23 && row.sourceRef.verse === 17))
      .to.equal(false);
  });

  it("keeps 3 John source verses 14 and 15 separate under canonical verse 14", () => {
    const index = createKoreanCanonicalCrosswalkIndex(koreanCorpus());
    const canonical = reference("3john", 1, 14);
    const source14 = reference("3john", 1, 14);
    const source15 = reference("3john", 1, 15);
    const rows = index.canonicalToSources(canonical);

    expect(index.sourceToCanonical(source14)).to.deep.equal([canonical]);
    expect(index.sourceToCanonical(source15)).to.deep.equal([canonical]);
    expect(rows.map(row => row.sourceRef)).to.deep.equal([source14, source15]);
    expect(rows[0].source).not.to.equal(rows[1].source);
    expect(rows[0].source.text).to.equal("KRV 3john 1:14");
    expect(rows[1].source.text).to.equal("KRV 3 John 1:15");
  });

  it("indexes each source row once, preserves text, and reports approved totals", () => {
    const corpus = koreanCorpus();
    const originalTexts = corpus.map(row => row.text);
    const index = createKoreanCanonicalCrosswalkIndex(corpus);

    expect(index.sourceVerseCount).to.equal(31085);
    expect(index.sourceRows).to.have.length(31085);
    expect(index.mappedCanonicalReferenceCount).to.equal(31091);
    expect(index.sourceRows.every((row, position) => row.source === corpus[position])).to.equal(true);
    expect(index.sourceRows.map(row => row.source.text)).to.deep.equal(originalTexts);
    expect(corpus.map(row => row.text)).to.deep.equal(originalTexts);

    for (const row of index.sourceRows) {
      expect(index.sourceRow(row.sourceRef)).to.equal(row.source);
      for (const canonicalRef of row.canonicalRefs) {
        expect(index.canonicalToSources(canonicalRef).some(candidate => candidate.source === row.source)).to.equal(true);
      }
    }
  });

  it("indexes the exact pinned Korean XML without changing source rows or text", function () {
    if (!realSourcePath) this.skip();
    this.timeout(10000);
    const bytes = fs.readFileSync(realSourcePath!);
    expect(verifyKoreanSource(bytes)).to.include({
      revision: "68b2745a4373",
      sha256: "fa55e0dcd7ee1dd3cced563b1e3108c01c6bd774f095a3e773996c4b0a2e7f24",
    });
    const verses = parseOsis(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const originalTexts = verses.map(verse => verse.text);
    const index = createKoreanCanonicalCrosswalkIndex(verses);

    expect(index.sourceVerseCount).to.equal(31085);
    expect(index.mappedCanonicalReferenceCount).to.equal(31091);
    expect(index.sourceRows.every((row, position) => row.source === verses[position])).to.equal(true);
    expect(index.sourceRows.map(row => row.source.text)).to.deep.equal(originalTexts);
  });
});
