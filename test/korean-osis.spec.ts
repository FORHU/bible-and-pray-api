import fs from "fs";
import { expect } from "chai";
import { describe, it } from "mocha";
import { canonicalBooks } from "../src/models/canon";
import { verifyKoreanSource } from "../src/scripts/admission/korean-import";
import {
  canonicalOsisReferences,
  KOREAN_SOURCE_EXTRAS,
  KOREAN_SOURCE_GAPS,
  OSIS_BOOKS,
  OsisVerse,
  parseOsis,
  validateKoreanCorpus,
} from "../src/scripts/admission/osis";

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

describe("Korean OSIS admission", () => {
  it("maps every OSIS book code to the canonical BibleNPrayer book id in order", () => {
    expect(OSIS_BOOKS.map(book => book.id)).to.deep.equal(canonicalBooks.map(book => book.id));
    expect(OSIS_BOOKS.map(book => book.osis)).to.deep.equal([
      "Gen", "Exod", "Lev", "Num", "Deut", "Josh", "Judg", "Ruth", "1Sam", "2Sam", "1Kgs", "2Kgs",
      "1Chr", "2Chr", "Ezra", "Neh", "Esth", "Job", "Ps", "Prov", "Eccl", "Song", "Isa", "Jer", "Lam",
      "Ezek", "Dan", "Hos", "Joel", "Amos", "Obad", "Jonah", "Mic", "Nah", "Hab", "Zeph", "Hag", "Zech",
      "Mal", "Matt", "Mark", "Luke", "John", "Acts", "Rom", "1Cor", "2Cor", "Gal", "Eph", "Phil", "Col",
      "1Thess", "2Thess", "1Tim", "2Tim", "Titus", "Phlm", "Heb", "Jas", "1Pet", "2Pet", "1John", "2John",
      "3John", "Jude", "Rev",
    ]);
  });

  it("reads namespaced OSIS elements and preserves Korean Unicode, entities, and source order", () => {
    const xml = [
      '<b:osis xmlns:b="urn:osis">',
      '<b:osisText><b:div type="book" osisID="Ps">',
      '<b:chapter osisID="Ps.3">',
      '<b:verse osisID="Ps.3.2">여호와여, 어찌하여 &amp; 그러하십니까</b:verse>',
      '<b:verse osisID="Ps.3.1">여호와는 나의 방패시요</b:verse>',
      '</b:chapter></b:div></b:osisText></b:osis>',
    ].join("");
    expect(parseOsis(xml)).to.deep.equal([
      { book: "psalms", chapter: 3, verse: 2, text: "여호와여, 어찌하여 & 그러하십니까" },
      { book: "psalms", chapter: 3, verse: 1, text: "여호와는 나의 방패시요" },
    ]);
  });

  it("rejects malformed XML, duplicate refs, empty verses, invalid OSIS ids, and nested verse markup", () => {
    const xml = (verses: string) => `<osis><osisText><div>${verses}</div></osisText></osis>`;
    const verse = (id: string, text: string) => `<verse osisID="${id}">${text}</verse>`;
    expect(() => parseOsis(xml(verse("Gen.1.1", "첫째") + verse("Gen.1.1", "중복"))))
      .to.throw("genesis 1:1: duplicate verse reference");
    expect(() => parseOsis(xml(verse("Gen.1.1", "  ")))).to.throw("genesis 1:1: empty verse text");
    expect(() => parseOsis(xml(verse("Gen.1", "잘못된 참조")))).to.throw("Gen.1: invalid OSIS verse reference");
    expect(() => parseOsis(xml(verse("Gen.1.1", "<hi>표시</hi>")))).to.throw("nested XML markup is not supported");
    expect(() => parseOsis("<osis><verse osisID=\"Gen.1.1\">닫히지 않음</osis>"))
      .to.throw("Invalid XML");
  });

  it("documents the exact 18 raw missing references and the source-only extra", () => {
    expect(KOREAN_SOURCE_GAPS.map(gap => gap.reference)).to.deep.equal([
      "Isaiah 30:2", "Isaiah 48:2", "Jeremiah 21:2", "Ezekiel 24:5", "Matthew 18:11",
      "Mark 9:44", "Mark 9:46", "Mark 11:26", "Mark 15:28", "Luke 17:36", "Luke 23:17",
      "Acts 8:37", "Acts 15:26", "Acts 15:34", "Acts 28:29", "Romans 9:2", "Romans 16:24",
      "2 Corinthians 13:14",
    ]);
    expect(KOREAN_SOURCE_EXTRAS.map(extra => extra.reference)).to.deep.equal(["3 John 1:15"]);
  });

  it("builds the full 66-book canonical reference set from per-chapter counts", () => {
    const references = canonicalOsisReferences();
    expect(references).to.have.length(31102);
    expect(new Set(references.map(ref => `${ref.book} ${ref.chapter}:${ref.verse}`)).size).to.equal(31102);
    expect(new Set(references.map(ref => ref.book)).size).to.equal(66);
    expect(new Set(references.map(ref => `${ref.book} ${ref.chapter}`)).size).to.equal(1189);
    for (const book of canonicalBooks) {
      expect(references.filter(ref => ref.book === book.id)).to.have.length(book.verses);
    }
  });

  it("accepts exactly the documented KRV differences and preserves every supplied text", () => {
    const corpus = koreanCorpus();
    const textBefore = corpus.map(row => row.text);

    const report = validateKoreanCorpus(corpus);

    expect(report.problems).to.deep.equal([]);
    expect(report).to.include({ books: 66, chapters: 1189, verses: 31085 });
    expect(report.gaps).to.deep.equal(KOREAN_SOURCE_GAPS.map(gap => gap.reference));
    expect(report.extras).to.deep.equal(KOREAN_SOURCE_EXTRAS.map(extra => extra.reference));
    expect(corpus.map(row => row.text)).to.deep.equal(textBefore);
    expect(corpus.some(row => row.book === "luke" && row.chapter === 23 && row.verse === 17)).to.equal(false);
    expect(corpus.find(row => row.book === "3john" && row.chapter === 1 && row.verse === 15)?.text)
      .to.equal("KRV 3 John 1:15");
  });

  it("rejects a missing trailing canonical verse", () => {
    const corpus = koreanCorpus().filter(row => !(row.book === "revelation" && row.chapter === 22 && row.verse === 21));
    expect(validateKoreanCorpus(corpus).problems.join("\n")).to.include("Revelation 22:21: unexpected missing canonical reference");
  });

  it("rejects an undocumented missing middle verse", () => {
    const corpus = koreanCorpus().filter(row => !(row.book === "genesis" && row.chapter === 1 && row.verse === 2));
    expect(validateKoreanCorpus(corpus).problems.join("\n")).to.include("Genesis 1:2: unexpected missing canonical reference");
  });

  it("rejects an undocumented extra source reference", () => {
    const corpus = koreanCorpus();
    corpus.push({ book: "genesis", chapter: 1, verse: 32, text: "extra" });
    expect(validateKoreanCorpus(corpus).problems.join("\n")).to.include("Genesis 1:32: unexpected extra source reference");
  });

  it("rejects a duplicate reference", () => {
    const corpus = koreanCorpus();
    corpus.push({ ...corpus[0] });
    expect(validateKoreanCorpus(corpus).problems.join("\n")).to.include("duplicate verse reference");
  });

  it("rejects an invalid chapter reference", () => {
    const corpus = koreanCorpus();
    corpus.push({ book: "genesis", chapter: 51, verse: 1, text: "invalid" });
    expect(validateKoreanCorpus(corpus).problems.join("\n")).to.include("genesis 51:1: invalid chapter");
  });

  const realSourceTest = realSourcePath ? it : it.skip;
  realSourceTest("validates the exact pinned Korean source file without changing its text", function () {
    this.timeout(10000);
    const bytes = fs.readFileSync(realSourcePath!);
    expect(verifyKoreanSource(bytes)).to.include({
      revision: "68b2745a4373",
      sha256: "fa55e0dcd7ee1dd3cced563b1e3108c01c6bd774f095a3e773996c4b0a2e7f24",
    });
    const sourceText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const verses = parseOsis(sourceText);
    const originalTexts = verses.map(row => row.text);

    const report = validateKoreanCorpus(verses);

    expect(report.problems).to.deep.equal([]);
    expect(report).to.include({ books: 66, chapters: 1189, verses: 31085 });
    expect(report.gaps).to.deep.equal(KOREAN_SOURCE_GAPS.map(gap => gap.reference));
    expect(report.extras).to.deep.equal(KOREAN_SOURCE_EXTRAS.map(extra => extra.reference));
    expect(verses.map(row => row.text)).to.deep.equal(originalTexts);
  });
});
