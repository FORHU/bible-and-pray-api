import { expect } from "chai";
import express from "express";
import { describe, it } from "mocha";
import request from "supertest";
import { createBibleRouter } from "../src/routes/bible.route";
import { createProviderGet, fetchChapter } from "../src/services/bible.service";

function appWith() {
  const app = express();
  app.use("/api/v1/bible", createBibleRouter(async ref => [{ verse: 1, text: `${ref.version} ${ref.book} ${ref.chapter}` }]));
  return app;
}

describe("Bible translations", () => {
  it("lists English (the default) first, then the other translations by English language name", async () => {
    const res = await request(appWith()).get("/api/v1/bible/versions").expect(200);
    // Admitted texts with all 66 books, then our own Tagalog translation under Tagalog.
    expect(res.body.map((v: { id: string }) => v.id)).to.deep.equal([
      "en-asv", "en-oat", "arb-kehm", "ny-tccl", "cs-bkr", "ee-oal", "de-tkw", "kor-korean", "ko-oat", "sr-Latn-srp1865", "es-bes", "tl-draft",
    ]);
    expect(res.body[0]).to.include({ language: "English", languageCode: "en", abbreviation: "ASV", textDirection: "ltr" });
    expect(res.body[1]).to.include({ language: "English", languageCode: "en", abbreviation: "OAT", textDirection: "ltr" });
    expect(res.body[2]).to.include({ language: "العربية", languageCode: "ar", abbreviation: "KEHM", textDirection: "rtl" });
    expect(res.body[6]).to.include({ language: "Deutsch", languageCode: "de" });
    expect(res.body[0]).to.not.have.property("books");
  });

  it("reads voiced totals once when requested and includes translations with no recordings", async () => {
    let reads = 0;
    const app = express();
    app.use("/api/v1/bible", createBibleRouter(undefined, async () => {
      reads++;
      return new Map([["en-asv", 4]]);
    }));
    const plain = await request(app).get("/api/v1/bible/versions").expect(200);
    expect(reads).to.equal(0);
    const detailed = await request(app).get("/api/v1/bible/versions?includeProgress=true").expect(200);
    expect(reads).to.equal(1);
    expect(detailed.body).to.deep.equal(plain.body.map((version: { id: string }) => ({
      ...version, totalVerses: 31102, voicedVerses: version.id === "en-asv" ? 4 : 0,
    })));
  });

  it("lets browsers keep books for a day but asks them to check the list of translations each time", async () => {
    const app = appWith();
    // A new translation must show up at once; the ETag keeps the check cheap (304 when unchanged).
    const versions = await request(app).get("/api/v1/bible/versions").expect(200);
    expect(versions.headers["cache-control"]).to.equal("no-cache");
    const books = await request(app).get("/api/v1/bible/es-bes/books").expect(200);
    expect(books.headers["cache-control"]).to.equal("public, max-age=86400");
  });

  it("names books in the translation's language and uses its own chapter counts", async () => {
    const res = await request(appWith()).get("/api/v1/bible/de-tkw/books").expect(200);
    expect(res.body).to.have.length(66);
    expect(res.body[0]).to.deep.equal({ id: "genesis", name: "1. Mose", order: 1, chapters: 50, verses: 1533 });
    expect(res.body.find((b: { id: string }) => b.id === "joel").chapters).to.equal(4);
    expect(res.body.find((b: { id: string }) => b.id === "malachi").chapters).to.equal(3);
    expect(res.body[0]).to.not.have.property("folder");
  });

  it("reads a chapter that exists in one translation and refuses it in another", async () => {
    const app = appWith();
    const english = await request(app).get("/api/v1/bible/en-asv/books/malachi/chapters/4").expect(200);
    expect(english.body.verses[0].text).to.equal("en-asv malachi 4");
    await request(app).get("/api/v1/bible/de-tkw/books/malachi/chapters/4").expect(404);
    await request(app).get("/api/v1/bible/de-tkw/books/joel/chapters/4").expect(200);
  });

  it("fetches German chapters from the provider's localized, URL-encoded folder", async () => {
    let requested = "";
    const verses = await fetchChapter({ version: "de-tkw", book: "1kings", chapter: 2 }, async path => {
      requested = path;
      return { data: { data: [{ book: "1. Könige", chapter: "2", verse: "1", text: " Als nun die Zeit kam " }] } };
    });
    expect(requested).to.equal("de-tkw/books/1.k%C3%B6nige/chapters/2.json");
    expect(verses).to.deep.equal([{ verse: 1, text: "Als nun die Zeit kam" }]);
  });

  it("names Arabic books in Arabic, from the provider's own book names", async () => {
    const res = await request(appWith()).get("/api/v1/bible/arb-kehm/books").expect(200);
    expect(res.body).to.have.length(66);
    expect(res.body[0]).to.include({ id: "genesis", name: "التكوين", order: 1, chapters: 50 });
  });

  it("fetches Arabic chapters from the provider's URL-encoded Arabic folder", async () => {
    let requested = "";
    const text = "فِي الْبَدْءِ خَلَقَ اللهُ السَّمَاوَاتِ وَالأَرْضَ،";
    const verses = await fetchChapter({ version: "arb-kehm", book: "genesis", chapter: 1 }, async path => {
      requested = path;
      return { data: { data: [{ book: "التكوين", chapter: "1", verse: "1", text }] } };
    });
    expect(requested).to.equal(`arb-kehm/books/${encodeURIComponent("التكوين")}/chapters/1.json`);
    expect(verses).to.deep.equal([{ verse: 1, text }]);
  });

  it("falls back to the second mirror when the first refuses, but not for a missing chapter", async () => {
    const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { isAxiosError: true, response: { status } });
    const asked: string[] = [];
    const get = createProviderGet(
      async path => {
        asked.push(`cdn:${path}`);
        throw httpError(path.includes("missing") ? 404 : 403);
      },
      async path => {
        asked.push(`raw:${path}`);
        return { data: "from raw" };
      },
    );

    expect(await get("de-tkw/books/1.k%C3%B6nige/chapters/1.json")).to.deep.equal({ data: "from raw" });
    try {
      await get("missing.json");
      expect.fail("expected the 404 to propagate");
    } catch (error) {
      expect((error as { response: { status: number } }).response.status).to.equal(404);
    }
    expect(asked).to.deep.equal(["cdn:de-tkw/books/1.k%C3%B6nige/chapters/1.json", "raw:de-tkw/books/1.k%C3%B6nige/chapters/1.json", "cdn:missing.json"]);
  });

  it("serves Serbian with the letters its provider copy garbles repaired", async () => {
    const verses = await fetchChapter({ version: "sr-Latn-srp1865", book: "john", chapter: 3 }, async () => ({
      data: { data: [{ book: "Jovanu", chapter: "3", verse: "3", text: "Odgovori Isus i reèe mu: Æe li se roditi" }] },
    }));
    expect(verses).to.deep.equal([{ verse: 3, text: "Odgovori Isus i reče mu: Će li se roditi" }]);
  });

  it("serves the one merged row Arabic was admitted with under its first verse number", async () => {
    const verses = await fetchChapter({ version: "arb-kehm", book: "acts", chapter: 15 }, async () => ({
      data: { data: [
        { book: "أعمال", chapter: "15", verse: "24", text: "عَلِمْنَا" },
        { book: "أعمال", chapter: "15", verse: "25-26", text: "فَأَجْمَعْنَا بِرَأْيٍ وَاحِدٍ" },
        { book: "أعمال", chapter: "15", verse: "27", text: "فَأَرْسَلْنَا" },
      ] },
    }));
    expect(verses.map(v => v.verse)).to.deep.equal([24, 25, 27]);
    expect(verses[1].text).to.equal("فَأَجْمَعْنَا بِرَأْيٍ وَاحِدٍ");
  });

  it("still refuses merged rows nobody admitted", async () => {
    try {
      await fetchChapter({ version: "arb-kehm", book: "acts", chapter: 16 }, async () => ({
        data: { data: [{ book: "أعمال", chapter: "16", verse: "1-2", text: "ثُمَّ وَصَلَ" }] },
      }));
      expect.fail("expected a ScriptureError");
    } catch (error) {
      expect((error as { status: number }).status).to.equal(502);
    }
  });

  it("rejects provider rows that belong to a different book", async () => {
    try {
      await fetchChapter({ version: "en-asv", book: "genesis", chapter: 1 }, async () => ({
        data: { data: [{ book: "Exodus", chapter: 1, verse: 1, text: "Now these are the names" }] },
      }));
      expect.fail("expected a ScriptureError");
    } catch (error) {
      expect((error as { status: number }).status).to.equal(502);
    }
  });
});
