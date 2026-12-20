import { expect } from "chai";
import Ajv from "ajv";
import express from "express";
import { describe, it } from "mocha";
import request from "supertest";
import { findTranslation, publicBook } from "../src/models/bible.model";
import { canonicalOsisReferences, KOREAN_SOURCE_EXTRAS, KOREAN_SOURCE_GAPS } from "../src/scripts/admission/osis";
import { createKoreanBibleService } from "../src/services/korean-bible.service";
import { createBibleRouter } from "../src/routes/bible.route";
import type { ChapterRef, Verse } from "../src/models/bible.model";
import spec from "../src/docs/swagger";

const chapterPath = "/v1/bible/{version}/books/{book}/chapters/{chapter}";
const passagePath = `${chapterPath}/verses/{verse}`;
const document = spec as {
  components: { schemas: Record<string, object> };
  paths: Record<string, { get: { responses: Record<string, {
    content: { "application/json": { schema: object } };
  }> } }>;
};

/** No seeded chapters: Korean is read from its provisioned corpus. */
const noSeededText = async () => null;

function responseValidator(route: string, component?: string) {
  // OpenAPI annotation keywords (for example `example`) do not constrain JSON instances.
  return new Ajv({ strict: false, allErrors: true }).compile({
    components: document.components,
    ...(component ? { $ref: `#/components/schemas/${component}` }
      : document.paths[route].get.responses["200"].content["application/json"].schema),
  });
}

function appWith() {
  const gaps = new Set(KOREAN_SOURCE_GAPS.map(gap => `${gap.book} ${gap.chapter}:${gap.verse}`));
  const verses = canonicalOsisReferences()
    .filter(row => !gaps.has(`${row.book} ${row.chapter}:${row.verse}`))
    .map(row => ({ ...row, text: `fixture ${row.book} ${row.chapter}:${row.verse}` }));
  for (const extra of KOREAN_SOURCE_EXTRAS) {
    verses.push({ book: extra.book, chapter: extra.chapter, verse: extra.verse, text: `fixture ${extra.reference}` });
  }
  const chapters = new Map<string, { book: string; chapter: number; verses: { verse: number; text: string }[] }>();
  for (const { book, chapter, verse, text } of verses) {
    const key = `${book}.${chapter}`;
    let row = chapters.get(key);
    if (!row) {
      row = { book, chapter, verses: [] };
      chapters.set(key, row);
    }
    row.verses.push({ verse, text });
  }
  const korean = createKoreanBibleService({ findAll: async () => [...chapters.values()] });
  const app = express();
  app.use("/api/v1/bible", createBibleRouter(async (_ref: ChapterRef): Promise<Verse[]> => {
    throw new Error("Korean reads must use the provisioned Korean corpus.");
  }, undefined, korean, undefined, noSeededText));
  return app;
}

describe("Korean Bible routes", () => {
  it("validates the actual Korean chapter response against its documented alternatives", async () => {
    const result = await request(appWith()).get("/api/v1/bible/kor-korean/books/luke/chapters/23").expect(200);
    const validate = responseValidator(chapterPath);
    const validateKorean = responseValidator(chapterPath, "KoreanChapter");

    expect(validate(result.body), JSON.stringify(validate.errors)).to.equal(true);
    expect(validateKorean(result.body), JSON.stringify(validateKorean.errors)).to.equal(true);
    expect(validate({ ...result.body, verses: [{ ...result.body.verses[0], text: 123 }] })).to.equal(false);
    const withoutSourceRevision = { ...result.body };
    delete withoutSourceRevision.sourceRevision;
    expect(validateKorean(withoutSourceRevision)).to.equal(false);
  });

  it("validates the actual Korean source-verse response against its documented alternatives", async () => {
    const result = await request(appWith())
      .get("/api/v1/bible/kor-korean/books/genesis/chapters/1/verses/1").expect(200);
    const validate = responseValidator(passagePath);
    const validateKorean = responseValidator(passagePath, "KoreanPassage");

    expect(validate(result.body), JSON.stringify(validate.errors)).to.equal(true);
    expect(validateKorean(result.body), JSON.stringify(validateKorean.errors)).to.equal(true);
    expect(validate({ ...result.body, text: 123 })).to.equal(false);
    const withoutSourceReference = { ...result.body };
    delete withoutSourceReference.sourceReference;
    expect(validateKorean(withoutSourceReference)).to.equal(false);
  });

  it("continues to validate ordinary non-Korean chapter and verse responses", async () => {
    const app = express();
    app.use("/api/v1/bible", createBibleRouter(async () => [{ verse: 1, text: "non-Korean response fixture" }]));
    for (const [route, url] of [
      [chapterPath, "/api/v1/bible/en-asv/books/genesis/chapters/1"],
      [passagePath, "/api/v1/bible/en-asv/books/genesis/chapters/1/verses/1"],
    ]) {
      const result = await request(app).get(url).expect(200);
      const validate = responseValidator(route);
      expect(validate(result.body), JSON.stringify(validate.errors)).to.equal(true);
    }
  });

  it("serves source-numbered chapter rows with mapping metadata and a separate Luke absence note", async () => {
    const result = await request(appWith()).get("/api/v1/bible/kor-korean/books/luke/chapters/23").expect(200);

    expect(result.body.referenceSystem).to.equal("source");
    expect(result.body.sourceRevision).to.equal("68b2745a4373");
    expect(result.body.verses.some((row: { verse: number }) => row.verse === 17)).to.equal(false);
    expect(result.body.absenceNotes).to.deep.equal([{
      canonicalReference: { book: "luke", chapter: 23, verse: 17 }, kind: "absence_note", text: "\uC5C6\uC74C",
    }]);
  });

  it("returns the complete combined source row for a canonical reference", async () => {
    const result = await request(appWith())
      .get("/api/v1/bible/kor-korean/canonical/isaiah/30/2").expect(200);

    expect(result.body).to.deep.equal({
      version: "kor-korean",
      referenceSystem: "canonical",
      canonicalReference: { book: "isaiah", chapter: 30, verse: 2 },
      resolution: "mapped",
      sourceRows: [{
        sourceReference: { book: "isaiah", chapter: 30, verse: 1 },
        canonicalReferences: [
          { book: "isaiah", chapter: 30, verse: 1 },
          { book: "isaiah", chapter: 30, verse: 2 },
        ],
        text: "fixture isaiah 30:1",
      }],
    });
  });

  it("returns both Korean 3 John source rows for canonical 1:14", async () => {
    const result = await request(appWith())
      .get("/api/v1/bible/kor-korean/canonical/3john/1/14").expect(200);

    expect(result.body.resolution).to.equal("mapped");
    expect(result.body.sourceRows.map((row: { sourceReference: unknown }) => row.sourceReference)).to.deep.equal([
      { book: "3john", chapter: 1, verse: 14 },
      { book: "3john", chapter: 1, verse: 15 },
    ]);
  });

  it("returns empty source rows for all eleven canonical absences", async () => {
    const absent = [
      ["matthew", 18, 11], ["mark", 9, 44], ["mark", 9, 46], ["mark", 11, 26],
      ["mark", 15, 28], ["luke", 17, 36], ["luke", 23, 17], ["acts", 8, 37],
      ["acts", 15, 34], ["acts", 28, 29], ["romans", 16, 24],
    ] as const;
    const app = appWith();

    for (const [book, chapter, verse] of absent) {
      const response = await request(app)
        .get(`/api/v1/bible/kor-korean/canonical/${book}/${chapter}/${verse}`).expect(200);
      expect(response.body.resolution).to.equal("absent");
      expect(response.body.sourceRows).to.deep.equal([]);
      if (book === "luke" && verse === 17) {
        expect(response.body.absenceNote).to.deep.equal({ kind: "absence_note", text: "\uC5C6\uC74C" });
      } else {
        expect(response.body).not.to.have.property("absenceNote");
      }
    }
  });

  it("returns 404 for invalid canonical book, chapter, verse, or non-Korean lookup", async () => {
    const app = appWith();
    await request(app).get("/api/v1/bible/kor-korean/canonical/not-a-book/1/1").expect(404);
    await request(app).get("/api/v1/bible/kor-korean/canonical/genesis/51/1").expect(404);
    await request(app).get("/api/v1/bible/kor-korean/canonical/3john/1/15").expect(404);
    await request(app).get("/api/v1/bible/kor-korean/canonical/genesis/1/nope").expect(404);
    await request(app).get("/api/v1/bible/en-asv/canonical/genesis/1/1").expect(404);
  });

  it("fails closed when Korean database records are unavailable instead of using the provider", async () => {
    const korean = createKoreanBibleService({ findAll: async () => [] });
    let providerReads = 0;
    const app = express();
    app.use("/api/v1/bible", createBibleRouter(async () => {
      providerReads++;
      throw new Error("generic provider must not serve Korean");
    }, undefined, korean, undefined, noSeededText));

    await request(app).get("/api/v1/bible/kor-korean/books/genesis/chapters/1").expect(503);
    await request(app).get("/api/v1/bible/kor-korean/books").expect(503);
    expect(providerReads).to.equal(0);
  });

  it("adds sourceVerses only to Korean book catalogue entries", async () => {
    const app = appWith();
    const korean = await request(app).get("/api/v1/bible/kor-korean/books").expect(200);
    const english = await request(app).get("/api/v1/bible/en-asv/books").expect(200);

    expect(korean.body).to.have.length(66);
    expect(korean.body[0]).to.include({ id: "genesis", verses: 1533 });
    expect(korean.body[0].sourceVerses).to.be.a("number");
    expect(korean.body.reduce((total: number, book: { sourceVerses: number }) => total + book.sourceVerses, 0))
      .to.equal(31085);
    expect(english.body[0]).to.deep.equal(publicBook(findTranslation("en-asv")!.books[0]));
    expect(english.body[0]).not.to.have.property("sourceVerses");
  });
});
