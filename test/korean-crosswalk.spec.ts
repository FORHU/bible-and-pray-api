import fs from "fs";
import { expect } from "chai";
import { describe, it } from "mocha";
import { canonicalOsisReferences, KOREAN_SOURCE_EXTRAS, KOREAN_SOURCE_GAPS, parseOsis } from "../src/scripts/admission/osis";
import type { OsisVerse } from "../src/scripts/admission/osis";
import { verifyKoreanSource } from "../src/scripts/admission/korean-import";
import {
  KOREAN_CANONICAL_CROSSWALK,
  KoreanCanonicalCrosswalkManifest,
  koreanSourceRefId,
  validateKoreanCrosswalk,
} from "../src/scripts/admission/korean-canonical-crosswalk";

const realSourcePath = process.env.KOREAN_OSIS_TEST_FILE;
const requiresRealSource = /^(1|true)$/i.test(process.env.CI ?? "") ||
  process.env.KOREAN_OSIS_REQUIRE_REAL_SOURCE === "1";
if (requiresRealSource && !realSourcePath) {
  throw new Error("KOREAN_OSIS_TEST_FILE is required for Korean release verification.");
}

function koreanCorpus(): OsisVerse[] {
  const gaps = new Set(KOREAN_SOURCE_GAPS.map(gap => `${gap.book} ${gap.chapter}:${gap.verse}`));
  const corpus = canonicalOsisReferences()
    .filter(reference => !gaps.has(`${reference.book} ${reference.chapter}:${reference.verse}`))
    .map(reference => ({ ...reference, text: `KRV ${reference.book} ${reference.chapter}:${reference.verse}` }));
  for (const extra of KOREAN_SOURCE_EXTRAS) {
    corpus.push({ book: extra.book, chapter: extra.chapter, verse: extra.verse, text: `KRV ${extra.reference}` });
  }
  return corpus;
}

function bySourceRef(report: ReturnType<typeof validateKoreanCrosswalk>, sourceRef: string) {
  return report.sourceRows.find(row => row.sourceRef === sourceRef)!;
}

describe("Korean canonical crosswalk", () => {
  it("pins the exact KRV and canonical inventory provenance", () => {
    expect(KOREAN_CANONICAL_CROSSWALK.source).to.include({
      file: "kor-korean.osis.xml",
      revision: "68b2745a4373",
      sha256: "fa55e0dcd7ee1dd3cced563b1e3108c01c6bd774f095a3e773996c4b0a2e7f24",
      sizeBytes: 5789781,
    });
    expect(KOREAN_CANONICAL_CROSSWALK.canonicalInventory).to.include({
      file: "eng-kjv.osis.xml",
      revision: "68b2745a4373",
      sha256: "eeeae647fc28360ce47f9c0d5cc3b397b7fdd9913fe53dc9f44eb6deee50e253",
      books: 66,
      chapters: 1189,
      references: 31102,
    });
  });

  it("expands identity mappings across all books and classifies all 18 source gaps", () => {
    const report = validateKoreanCrosswalk(koreanCorpus());
    expect(report).to.include({ books: 66, chapters: 1189, sourceVerses: 31085, mappedCanonicalReferences: 31091 });
    expect(report.sourceRows).to.have.length(31085);
    expect(report.canonicalAbsences).to.have.length(11);
    expect(report.sourceReferenceGaps).to.have.length(18);
    expect(report.sourceReferenceGaps.filter(gap => gap.disposition === "represented_by_source_row")).to.have.length(7);
    expect(report.sourceReferenceGaps.filter(gap => gap.disposition === "intentionally_absent")).to.have.length(11);
    expect(report.sourceOnlyReferences).to.deep.equal(["3John.1.15"]);
    expect(bySourceRef(report, "Gen.1.1").canonicalRefs).to.deep.equal(["Gen.1.1"]);
    expect(new Set(report.sourceRows.map(row => row.sourceRef)).size).to.equal(report.sourceRows.length);
    const overrideRefs = new Set(KOREAN_CANONICAL_CROSSWALK.sourceOverrides.map(override => override.sourceRef));
    for (const row of report.sourceRows.filter(sourceRow => !overrideRefs.has(sourceRow.sourceRef))) {
      expect(row.canonicalRefs, row.sourceRef).to.deep.equal([row.sourceRef]);
    }
  });

  it("uses overrides in place of identity and supports both mapping cardinalities", () => {
    const report = validateKoreanCrosswalk(koreanCorpus());
    expect(bySourceRef(report, "Isa.30.1").canonicalRefs).to.deep.equal(["Isa.30.1", "Isa.30.2"]);
    expect(bySourceRef(report, "2Cor.13.11").canonicalRefs).to.deep.equal(["2Cor.13.11", "2Cor.13.12"]);
    expect(bySourceRef(report, "2Cor.13.12").canonicalRefs).to.deep.equal(["2Cor.13.13"]);
    expect(bySourceRef(report, "2Cor.13.13").canonicalRefs).to.deep.equal(["2Cor.13.14"]);
    expect(report.canonicalToSourceRefs["3John.1.14"]).to.deep.equal(["3John.1.14", "3John.1.15"]);
    expect(bySourceRef(report, "3John.1.15").canonicalRefs).to.deep.equal(["3John.1.14"]);
  });

  it("keeps the complete exception mapping explicit and fixed to the audited boundaries", () => {
    expect(KOREAN_CANONICAL_CROSSWALK.sourceOverrides.map(({ sourceRef, canonicalRefs }) => [sourceRef, canonicalRefs]))
      .to.deep.equal([
        ["Isa.30.1", ["Isa.30.1", "Isa.30.2"]],
        ["Isa.48.1", ["Isa.48.1", "Isa.48.2"]],
        ["Jer.21.1", ["Jer.21.1", "Jer.21.2"]],
        ["Ezek.24.4", ["Ezek.24.4", "Ezek.24.5"]],
        ["Acts.15.25", ["Acts.15.25", "Acts.15.26"]],
        ["Rom.9.1", ["Rom.9.1", "Rom.9.2"]],
        ["2Cor.13.11", ["2Cor.13.11", "2Cor.13.12"]],
        ["2Cor.13.12", ["2Cor.13.13"]],
        ["2Cor.13.13", ["2Cor.13.14"]],
        ["3John.1.15", ["3John.1.14"]],
      ]);
  });

  it("distinguishes the seven represented gaps from the eleven absent references", () => {
    const report = validateKoreanCrosswalk(koreanCorpus());
    const represented = report.sourceReferenceGaps
      .filter(gap => gap.disposition === "represented_by_source_row")
      .map(gap => gap.sourceRef);
    const absent = report.sourceReferenceGaps
      .filter(gap => gap.disposition === "intentionally_absent")
      .map(gap => gap.sourceRef);
    expect(represented).to.deep.equal([
      "Isa.30.2", "Isa.48.2", "Jer.21.2", "Ezek.24.5", "Acts.15.26", "Rom.9.2", "2Cor.13.14",
    ]);
    expect(absent).to.deep.equal([
      "Matt.18.11", "Mark.9.44", "Mark.9.46", "Mark.11.26", "Mark.15.28", "Luke.17.36", "Luke.23.17",
      "Acts.8.37", "Acts.15.34", "Acts.28.29", "Rom.16.24",
    ]);
  });

  it("keeps Luke 23:17 absence metadata separate from source verse rows", () => {
    const report = validateKoreanCrosswalk(koreanCorpus());
    const lukeSourceRows = report.sourceRows.filter(row => row.sourceRef === "Luke.23.17");
    expect(lukeSourceRows).to.deep.equal([]);
    expect(KOREAN_CANONICAL_CROSSWALK.absenceNotes).to.deep.equal([{
      canonicalRef: "Luke.23.17",
      kind: "absence_note",
      text: "\uC5C6\uC74C",
      evidence: "YouVersion KRV edition 88, Luke 23:17 displays 17(없음). This is an editorial absence note, not source verse text.",
    }]);
    expect(report.canonicalAbsences).to.include("Luke.23.17");
  });

  it("returns original source rows and leaves every text value unchanged", () => {
    const corpus = koreanCorpus();
    const sourceTexts = corpus.map(row => row.text);
    const report = validateKoreanCrosswalk(corpus);
    expect(report.sourceRows.every(row => corpus.includes(row.source))).to.equal(true);
    expect(report.sourceRows.map(row => row.source.text)).to.deep.equal(sourceTexts);
    expect(corpus.map(row => row.text)).to.deep.equal(sourceTexts);
  });

  it("rejects a source override with an invalid canonical target", () => {
    const corpus = koreanCorpus();
    const manifest: KoreanCanonicalCrosswalkManifest = {
      ...KOREAN_CANONICAL_CROSSWALK,
      sourceOverrides: [
        ...KOREAN_CANONICAL_CROSSWALK.sourceOverrides,
        { sourceRef: "Gen.1.1", canonicalRefs: ["NotABook.1.1"], reason: "invalid-target regression" },
      ],
    };
    expect(() => validateKoreanCrosswalk(corpus, manifest)).to.throw("Gen.1.1: invalid canonical target NotABook.1.1");
  });

  it("rejects added, removed, or altered overrides outside the approved set", () => {
    const corpus = koreanCorpus();
    const added: KoreanCanonicalCrosswalkManifest = {
      ...KOREAN_CANONICAL_CROSSWALK,
      sourceOverrides: [
        ...KOREAN_CANONICAL_CROSSWALK.sourceOverrides,
        { sourceRef: "Gen.1.1", canonicalRefs: ["Gen.1.1", "Gen.1.2"], reason: "unapproved but valid target" },
      ],
    };
    const removed: KoreanCanonicalCrosswalkManifest = {
      ...KOREAN_CANONICAL_CROSSWALK,
      sourceOverrides: KOREAN_CANONICAL_CROSSWALK.sourceOverrides.filter(override => override.sourceRef !== "Isa.30.1"),
    };
    const altered: KoreanCanonicalCrosswalkManifest = {
      ...KOREAN_CANONICAL_CROSSWALK,
      sourceOverrides: KOREAN_CANONICAL_CROSSWALK.sourceOverrides.map(override =>
        override.sourceRef === "Isa.30.1"
          ? { ...override, canonicalRefs: ["Isa.30.1", "Isa.30.3"] }
          : override),
    };
    const error = "source overrides do not match the exact approved KRV override set";

    expect(() => validateKoreanCrosswalk(corpus, added)).to.throw(error);
    expect(() => validateKoreanCrosswalk(corpus, removed)).to.throw(error);
    expect(() => validateKoreanCrosswalk(corpus, altered)).to.throw(error);
  });

  it("rejects a duplicated approved override source reference", () => {
    const corpus = koreanCorpus();
    const approvedOverride = KOREAN_CANONICAL_CROSSWALK.sourceOverrides.find(override => override.sourceRef === "Isa.30.1")!;
    const manifest: KoreanCanonicalCrosswalkManifest = {
      ...KOREAN_CANONICAL_CROSSWALK,
      sourceOverrides: [
        ...KOREAN_CANONICAL_CROSSWALK.sourceOverrides,
        { ...approvedOverride, canonicalRefs: [...approvedOverride.canonicalRefs] },
      ],
    };

    expect(() => validateKoreanCrosswalk(corpus, manifest)).to.throw("source overrides do not match the exact approved KRV override set");
  });

  it("rejects a changed reason for an approved override", () => {
    const corpus = koreanCorpus();
    const manifest: KoreanCanonicalCrosswalkManifest = {
      ...KOREAN_CANONICAL_CROSSWALK,
      sourceOverrides: KOREAN_CANONICAL_CROSSWALK.sourceOverrides.map(override =>
        override.sourceRef === "Isa.30.1"
          ? { ...override, reason: "changed rationale only" }
          : override),
    };

    expect(() => validateKoreanCrosswalk(corpus, manifest)).to.throw("source overrides do not match the exact approved KRV override set");
  });

  it("rejects a gap assigned to a source row that does not cover it", () => {
    const corpus = koreanCorpus();
    const manifest: KoreanCanonicalCrosswalkManifest = {
      ...KOREAN_CANONICAL_CROSSWALK,
      sourceReferenceGaps: KOREAN_CANONICAL_CROSSWALK.sourceReferenceGaps.map(gap =>
        gap.sourceRef === "Isa.30.2" && gap.disposition === "represented_by_source_row"
          ? { ...gap, representedBySourceRef: "Isa.30.3" }
          : gap),
    };
    expect(() => validateKoreanCrosswalk(corpus, manifest)).to.throw("Isa.30.2: represented-by source row does not map to the missing canonical reference");
  });

  it("validates the exact pinned Korean XML when its path is provided", function () {
    if (!realSourcePath) this.skip();
    this.timeout(10000);
    const bytes = fs.readFileSync(realSourcePath!);
    expect(verifyKoreanSource(bytes)).to.include({ revision: "68b2745a4373" });
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const verses = parseOsis(xml);
    const report = validateKoreanCrosswalk(verses);
    expect(report).to.include({ books: 66, chapters: 1189, sourceVerses: 31085, mappedCanonicalReferences: 31091 });
    expect(report.sourceRows.map(row => koreanSourceRefId(row.source))).to.deep.equal(verses.map(row => koreanSourceRefId(row)));
  });
});
