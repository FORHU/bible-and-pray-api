import fs from "fs";
import { expect } from "chai";
import { describe, it } from "mocha";
import { translations } from "../src/models/bible.model";
import {
  OCCBT_ARCHIVE_SHA256,
  OCCBT_ARCHIVE_SIZE,
  OCCBT_ARCHIVE_URL,
  OCCBT_METADATA,
  decodeUsfmUtf8,
  extractUsfmZipEntries,
  parseVerifiedOccbTraditionalArchive,
  verifyOccbtTraditionalArchive,
} from "../src/scripts/admission/occb-traditional-import";
import { createOccbTraditionalCrosswalkIndex } from "../src/scripts/admission/occb-traditional-crosswalk";
import type { OccbtSourceRow } from "../src/scripts/admission/occb-traditional-crosswalk";
import { OCCBT_APPROVED_OVERRIDES, OCCBT_CROSSWALK_POLICY } from "../src/scripts/admission/occb-traditional-crosswalk-manifest";

const archivePath = process.env.OCCB_TRADITIONAL_USFM_TEST_FILE;
const requiresArchive = process.env.OCCB_TRADITIONAL_REQUIRE_REAL_SOURCE === "1";
if (requiresArchive && !archivePath) {
  throw new Error("OCCB_TRADITIONAL_USFM_TEST_FILE is required for OCCB Traditional source admission tests.");
}
const realArchiveTest = archivePath ? it : it.skip;

describe("OCCB Traditional admission and crosswalk", () => {
  it("pins the exact eBible source and keeps it outside the runtime catalogue", () => {
    expect(OCCBT_ARCHIVE_SIZE).to.equal(1_425_512);
    expect(OCCBT_ARCHIVE_SHA256).to.equal("ff572d70f636f61d3556aa089d7a19135935c0abfe4118a995018e7a8b56b719");
    expect(OCCBT_ARCHIVE_URL).to.equal("https://ebible.org/Scriptures/cmncbt_usfm.zip");
    expect(OCCBT_METADATA).to.include({ eBibleId: "cmncbt", language: "cmn", script: "Hant" });
    expect(OCCBT_CROSSWALK_POLICY.rangeVerse).to.include("inclusive canonical mapping edges");
    expect(OCCBT_CROSSWALK_POLICY.rangeVerse).to.include("one intact original source row");
    expect(OCCBT_APPROVED_OVERRIDES.map(override => [override.sourceReference, override.canonicalReferences]))
      .to.deep.equal([
        ["3JN.1.15", [{ book: "3john", chapter: 1, verse: 14 }]],
        ["REV.12.18", [{ book: "revelation", chapter: 13, verse: 1 }]],
      ]);
    expect(translations.some(translation => translation.id === "cmncbt")).to.equal(false);
  });

  it("rejects archive size and digest mismatches before admitting content", () => {
    expect(() => verifyOccbtTraditionalArchive(Buffer.from("not the pinned archive"))).to.throw("size mismatch");
    expect(() => verifyOccbtTraditionalArchive(Buffer.alloc(OCCBT_ARCHIVE_SIZE))).to.throw("SHA-256 mismatch");
  });

  it("rejects malformed ZIP containers and invalid UTF-8 entries", () => {
    expect(() => extractUsfmZipEntries(Buffer.from("not a ZIP archive"))).to.throw("malformed or invalid ZIP");
    expect(() => decodeUsfmUtf8(Buffer.from([0x76, 0xff]), "test.usfm")).to.throw("valid UTF-8");
  });

  realArchiveTest("validates the exact archive and the complete Traditional corpus", function () {
    this.timeout(30000);
    const bytes = fs.readFileSync(archivePath!);
    expect(bytes.byteLength).to.equal(OCCBT_ARCHIVE_SIZE);
    expect(verifyOccbtTraditionalArchive(bytes)).to.deep.equal({
      sha256: OCCBT_ARCHIVE_SHA256,
      size: OCCBT_ARCHIVE_SIZE,
    });

    const corpus = parseVerifiedOccbTraditionalArchive(bytes);
    const index = createOccbTraditionalCrosswalkIndex(corpus);
    const sourceFiles = new Map(
      extractUsfmZipEntries(bytes)
        .filter(entry => entry.path.endsWith(".usfm"))
        .map(entry => {
          const code = /^\d{2}-([A-Z0-9]{3})cmncbt\.usfm$/.exec(entry.path)![1];
          return [code, decodeUsfmUtf8(entry.bytes, entry.path)] as const;
        }),
    );
    const sourceOffsets = new Map<string, number>();
    expect(corpus.metadata).to.include({ eBibleId: "cmncbt", language: "cmn", script: "Hant" });
    expect(corpus.report).to.deep.equal({
      books: 66,
      chapters: 1189,
      sourceRows: 30961,
      rangeRows: 134,
      expandedSourceLabels: 31104,
    });
    expect(index.sourceRows).to.have.length(30961);
    expect(index.sourceRows.map(row => row.sourceOrder)).to.deep.equal(
      Array.from({ length: 30961 }, (_, position) => position + 1),
    );
    expect(index.sourceRows.every(row => row.text.length > 0 && row.rawUsfm.includes(row.text))).to.equal(true);
    expect(index.expandedMappingEdgeCount).to.equal(31104);
    expect(index.mappedCanonicalReferenceCount).to.equal(31102);
    expect(index.rangeRows).to.have.length(134);
    expect(index.sourceOnlyRows).to.deep.equal([]);

    for (const row of index.sourceRows) {
      const sourceFile = sourceFiles.get(row.sourceReference.bookCode)!;
      const offset = sourceFile.indexOf(row.rawUsfm, sourceOffsets.get(row.sourceReference.bookCode) ?? 0);
      expect(offset, `${row.sourceReference.key} must be an unchanged source slice`).to.be.at.least(0);
      const labelStart = row.rawUsfm.indexOf(row.sourceReference.label) + row.sourceReference.label.length;
      expect(row.text).to.equal(row.rawUsfm.slice(labelStart));
      sourceOffsets.set(row.sourceReference.bookCode, offset + row.rawUsfm.length);
    }

    const allTargets = index.sourceRows.flatMap(row => row.canonicalReferences.map(ref => `${ref.book}.${ref.chapter}.${ref.verse}`));
    const targetCounts = new Map<string, number>();
    for (const target of allTargets) targetCounts.set(target, (targetCounts.get(target) ?? 0) + 1);
    expect([...targetCounts.entries()].filter(([, count]) => count > 1).sort())
      .to.deep.equal([["3john.1.14", 2], ["revelation.13.1", 2]]);

    for (const row of index.rangeRows) {
      const range = /^([^.]*)\.(\d+)\.(\d+)-(\d+)$/.exec(row.sourceReference.key)!;
      const expectedVerses = Number(range[4]) - Number(range[3]) + 1;
      expect(row.canonicalReferences).to.have.length(expectedVerses, row.sourceReference.key);
      for (const canonicalReference of row.canonicalReferences) {
        const lookupRows = index.canonicalToSource(canonicalReference);
        expect(lookupRows.find(lookupRow => lookupRow.sourceRowId === row.sourceRowId)).to.equal(row);
      }
    }

    for (const row of index.sourceRows) {
      for (const reference of row.canonicalReferences) {
        expect(index.canonicalToSource(reference).find(candidate => candidate.sourceRowId === row.sourceRowId)).to.equal(row);
      }
    }

    const johnRows = index.canonicalToSource({ book: "3john", chapter: 1, verse: 14 });
    expect(johnRows.map(row => row.sourceReference.key)).to.deep.equal(["3JN.1.14", "3JN.1.15"]);
    expect(johnRows[0].sourceOrder).to.be.lessThan(johnRows[1].sourceOrder);
    expect(index.sourceToCanonical("3JN.1.15")).to.deep.equal([{ book: "3john", chapter: 1, verse: 14 }]);

    const revelationRows = index.canonicalToSource({ book: "revelation", chapter: 13, verse: 1 });
    expect(revelationRows.map(row => row.sourceReference.key)).to.deep.equal(["REV.12.18", "REV.13.1"]);
    expect(revelationRows[0].sourceOrder).to.be.lessThan(revelationRows[1].sourceOrder);
    expect(index.sourceToCanonical("REV.12.18")).to.deep.equal([{ book: "revelation", chapter: 13, verse: 1 }]);

    const isaiah38 = index.sourceChapterRows("isaiah", 38);
    expect(isaiah38.map(row => row.sourceReference.label)).to.deep.equal([
      "1", "2", "3", "4", "5", "6", "21", "22", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20",
    ]);
    expect(isaiah38.every((row, position) => position === 0 || row.sourceOrder > isaiah38[position - 1].sourceOrder)).to.equal(true);
  });

  it("keeps text-bearing source-only rows available for native source reading", () => {
    const sourceOnly: OccbtSourceRow = {
      sourceRowId: "test:source-only-1",
      sourceReference: { key: "GEN.1.999", bookCode: "GEN", book: "genesis", chapter: 1, label: "999" },
      sourceOrder: 1,
      text: "  source text remains intact  \n",
      rawUsfm: "\\v 999  source text remains intact  \n",
      isRange: false,
      canonicalReferences: [],
      mappingStatus: "source_only",
      mappingRationale: "No approved canonical target exists; retain the original source row.",
    };
    const index = createOccbTraditionalCrosswalkIndex([sourceOnly]);
    expect(index.sourceOnlyRows).to.have.length(1);
    expect(index.sourceOnlyRows[0]).to.include({
      sourceRowId: sourceOnly.sourceRowId,
      text: sourceOnly.text,
      rawUsfm: sourceOnly.rawUsfm,
      mappingStatus: "source_only",
    });
    expect(index.sourceChapterRows("genesis", 1)[0]).to.equal(index.sourceOnlyRows[0]);
    expect(index.sourceToCanonical("GEN.1.999")).to.deep.equal([]);
  });
});
