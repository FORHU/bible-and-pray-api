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
import { ScriptureError } from "../src/models/bible.model";
import koreanTranslation from "../src/models/translations/kor-korean";
import { createKoreanBibleRepository } from "../src/repositories/korean-bible.repository";
import { createKoreanBibleService } from "../src/services/korean-bible.service";

const realSourcePath = process.env.KOREAN_OSIS_TEST_FILE;
const requiresRealSource = /^(1|true)$/i.test(process.env.CI ?? "") ||
  process.env.KOREAN_OSIS_REQUIRE_REAL_SOURCE === "1";
if (requiresRealSource && !realSourcePath) {
  throw new Error("KOREAN_OSIS_TEST_FILE is required for Korean API source verification.");
}

type SourceRow = { book: string; chapter: number; verse: number; text: string };
type Chapter = { book: string; chapter: number; verses: { verse: number; text: string }[] };

function fixtureCorpus(): SourceRow[] {
  const gaps = new Set(KOREAN_SOURCE_GAPS.map(gap => `${gap.book} ${gap.chapter}:${gap.verse}`));
  const verses = canonicalOsisReferences()
    .filter(row => !gaps.has(`${row.book} ${row.chapter}:${row.verse}`))
    .map(row => ({ ...row, text: `fixture ${row.book} ${row.chapter}:${row.verse}` }));
  for (const extra of KOREAN_SOURCE_EXTRAS) {
    verses.push({ book: extra.book, chapter: extra.chapter, verse: extra.verse, text: `fixture ${extra.reference}` });
  }
  return verses;
}

function chaptersFrom(verses: readonly SourceRow[]): Chapter[] {
  const chapters = new Map<string, Chapter>();
  for (const { book, chapter, verse, text } of verses) {
    const key = `${book}.${chapter}`;
    let value = chapters.get(key);
    if (!value) {
      value = { book, chapter, verses: [] };
      chapters.set(key, value);
    }
    value.verses.push({ verse, text });
  }
  return [...chapters.values()];
}

const createService = (verses = fixtureCorpus()) => {
  const chapters = chaptersFrom(verses);
  let loads = 0;
  const service = createKoreanBibleService({
    findAll: async () => { loads++; return chapters; },
  });
  return { service, getLoads: () => loads, chapters };
};

describe("Korean Bible service", () => {
  it("loads only records for the registered Korean translation and pinned revision", async () => {
    let query: unknown;
    const repository = createKoreanBibleRepository({
      findMany: async (args: unknown) => { query = args; return []; },
    } as never);

    await repository.findAll();
    expect(query).to.deep.equal({
      where: { version: "kor-korean", revision: "68b2745a4373" },
      select: { book: true, chapter: true, verses: true },
    });
  });

  it("loads and validates the pinned reference inventory once, then keeps native chapter rows", async () => {
    const rows = fixtureCorpus();
    const { service, getLoads } = createService(rows);
    const chapter = await service.chapter("isaiah", 30);
    await service.chapter("isaiah", 30);

    expect(getLoads()).to.equal(1);
    expect(chapter.verses[0]).to.deep.equal({
      verse: 1,
      text: "fixture isaiah 30:1",
      sourceReference: { book: "isaiah", chapter: 30, verse: 1 },
      canonicalReferences: [
        { book: "isaiah", chapter: 30, verse: 1 },
        { book: "isaiah", chapter: 30, verse: 2 },
      ],
    });
    expect(chapter.referenceSystem).to.equal("source");
    expect(chapter.sourceRevision).to.equal("68b2745a4373");
    expect(rows.find(row => row.book === "isaiah" && row.chapter === 30 && row.verse === 1)?.text)
      .to.equal(chapter.verses[0].text);
  });

  it("fails closed when the provisioned source inventory is incomplete or malformed", async () => {
    const missing = fixtureCorpus().filter(row => !(row.book === "genesis" && row.chapter === 1 && row.verse === 1));
    const malformed = fixtureCorpus();
    malformed[0] = { ...malformed[0], text: "" };

    for (const verses of [missing, malformed]) {
      const service = createService(verses).service;
      try {
        await service.chapter("genesis", 1);
        expect.fail("expected invalid provisioned Korean data to be rejected");
      } catch (error) {
        expect(error).to.be.instanceOf(ScriptureError);
        expect((error as ScriptureError).status).to.equal(503);
      }
    }
  });

  it("keeps canonical absence notes separate from source rows", async () => {
    const { service } = createService();
    const chapter = await service.chapter("luke", 23);
    const result = await service.canonicalReference({ book: "luke", chapter: 23, verse: 17 });

    expect(chapter.verses.some(row => row.verse === 17)).to.equal(false);
    expect(chapter.absenceNotes).to.deep.equal([{
      canonicalReference: { book: "luke", chapter: 23, verse: 17 },
      kind: "absence_note",
      text: "\uC5C6\uC74C",
    }]);
    expect(result).to.deep.equal({
      resolution: "absent",
      sourceRows: [],
      absenceNote: { kind: "absence_note", text: "없음" },
    });
  });

  it("returns both separate 3 John source rows for canonical 1:14", async () => {
    const { service } = createService();
    const result = await service.canonicalReference({ book: "3john", chapter: 1, verse: 14 });

    expect(result.resolution).to.equal("mapped");
    expect(result.sourceRows.map(row => row.sourceReference)).to.deep.equal([
      { book: "3john", chapter: 1, verse: 14 },
      { book: "3john", chapter: 1, verse: 15 },
    ]);
    expect(result.sourceRows.map(row => row.text)).to.deep.equal([
      "fixture 3john 1:14", "fixture 3 John 1:15",
    ]);
  });

  it("reports actual source row counts for all 66 books", async () => {
    const { service } = createService();
    const counts = await service.sourceVerseCounts();

    expect(Object.keys(counts)).to.have.length(66);
    expect(Object.values(counts).reduce((total, count) => total + count, 0)).to.equal(31085);
    expect(counts["3john"]).to.equal(15);
  });

  it("preserves the exact source text and reference rows from the pinned OSIS file", function () {
    if (!realSourcePath) this.skip();
    this.timeout(20000);
    const bytes = fs.readFileSync(realSourcePath!);
    expect(verifyKoreanSource(bytes)).to.include({
      revision: "68b2745a4373",
      sha256: "fa55e0dcd7ee1dd3cced563b1e3108c01c6bd774f095a3e773996c4b0a2e7f24",
    });
    const verses = parseOsis(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as OsisVerse[];
    const { service } = createService(verses);

    const references = koreanTranslation.books.flatMap(book =>
      Array.from({ length: book.chapters }, (_, index) => ({ book: book.id, chapter: index + 1 })),
    );
    return Promise.all(references.map(reference => service.chapter(reference.book, reference.chapter)))
      .then(chapters => {
      const servedRows = chapters.flatMap((chapter, index) => chapter.verses.map(({ verse, text }) => ({
        ...references[index], verse, text,
      })));
      expect(servedRows).to.have.length(31085);
      expect(servedRows).to.deep.equal(verses.map(({ book, chapter, verse, text }) => ({ book, chapter, verse, text })));
    });
  });
});
