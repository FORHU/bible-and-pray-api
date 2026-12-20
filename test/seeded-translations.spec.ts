import "../src/utils/node-buffer-compat";
import { expect } from "chai";
import express, { Request } from "express";
import jwt from "jsonwebtoken";
import { describe, it } from "mocha";
import request from "supertest";
import { createDraftAccess } from "../src/middleware/draft-access";
import {
  canonicalBooks,
  ChapterRef,
  draftTranslations,
  findAnyTranslation,
  findTranslation,
  findTranslationBook,
  publicTranslation,
  ScriptureError,
  translations,
  Verse,
} from "../src/models/bible.model";
import { seededOverrideCredit, seededOverrides } from "../src/models/translations/seeded-overrides";
import { createBibleRouter } from "../src/routes/bible.route";
import { createChapterReader } from "../src/services/bible.service";

process.env.ACCESS_TOKEN_SECRET ||= "test-access-secret";

const SEEDED = ["en-draft", "ko-draft", "tl-draft"];
const seededTranslations = SEEDED.map(id => findAnyTranslation(id)!);
const echo = async (ref: ChapterRef): Promise<Verse[]> => [{ verse: 1, text: `${ref.version} ${ref.book} ${ref.chapter}` }];

function appWith(read = echo, seeded = async (_ref: ChapterRef): Promise<Verse[] | null> => null) {
  const app = express();
  app.use("/api/v1/bible", createBibleRouter(read, async () => new Map(), undefined, async () => false, seeded));
  return app;
}

describe("Seeded translations", () => {
  it("are English, Korean and Taglish translations we seed ourselves, with the 66 books", () => {
    expect(seededTranslations.map(t => [t.id, t.languageCode, t.source, t.status])).to.deep.equal([
      ["en-draft", "en", "seeded", "draft"],
      ["ko-draft", "ko", "seeded", "draft"],
      ["tl-draft", "tl", "seeded", undefined],
    ]);
    for (const translation of seededTranslations) {
      expect(translation.books.map(book => book.id)).to.deep.equal(canonicalBooks.map(book => book.id));
      expect(translation.books.every(book => book.name.trim() !== "")).to.equal(true);
      expect(translation.revision).to.match(/^[0-9a-f]{12}$/);
      expect(publicTranslation(translation)).to.not.have.any.keys("books", "revision");
    }
  });

  it("reach readers inside English and Korean, and as Tagalog's own entry", () => {
    // Our English and Korean text overrides ASV and KRV; they are not listed on their own.
    expect(seededOverrides).to.deep.equal({ "en-asv": "en-draft", "kor-korean": "ko-draft" });
    expect(draftTranslations.map(t => t.id)).to.deep.equal(["en-draft", "ko-draft"]);
    for (const id of ["en-draft", "ko-draft"]) expect(findTranslation(id)).to.equal(undefined);
    // Tagalog has no published translation, so the Taglish one is listed under it.
    expect(translations.filter(t => t.language === "Tagalog").map(t => t.id)).to.deep.equal(["tl-draft"]);
    expect(findTranslationBook("tl-draft", "job")).to.include({ id: "job", chapters: 42 });
  });

  it("are credited in the overridden translations' credit lines", () => {
    for (const id of ["en-asv", "kor-korean"]) {
      const translation = findTranslation(id)!;
      expect(publicTranslation(translation).attribution, id).to.equal(`${translation.attribution} ${seededOverrideCredit}`);
    }
    expect(publicTranslation(findTranslation("es-bes")!).attribution).to.not.contain(seededOverrideCredit);
  });

  it("list Tagalog for readers with no sign-in, and browsers check seeded text each time", async () => {
    const list = await request(appWith()).get("/api/v1/bible/versions").expect(200);
    const ids = list.body.map((v: { id: string }) => v.id);
    expect(ids).to.include("tl-draft");
    expect(ids).to.not.include.members(["en-draft", "ko-draft"]);

    const chapter = await request(appWith()).get("/api/v1/bible/tl-draft/books/job/chapters/28").expect(200);
    expect(chapter.body).to.deep.equal({ version: "tl-draft", book: "job", chapter: 28, verses: [{ verse: 1, text: "tl-draft job 28" }] });
    expect(chapter.headers["cache-control"]).to.equal("no-cache");

    // English chapters may hold seeded text, so they are checked each time too; their book list is not.
    const asv = await request(appWith()).get("/api/v1/bible/en-asv/books/job/chapters/28").expect(200);
    expect(asv.headers["cache-control"]).to.equal("no-cache");
    const books = await request(appWith()).get("/api/v1/bible/en-asv/books").expect(200);
    expect(books.headers["cache-control"]).to.equal("public, max-age=86400");
    const spanish = await request(appWith()).get("/api/v1/bible/es-bes/books/job/chapters/28").expect(200);
    expect(spanish.headers["cache-control"]).to.equal("public, max-age=86400");

    await request(appWith()).get("/api/v1/bible/en-draft/books/job/chapters/28").expect(404);
  });

  it("override Korean chapters on the Korean route, in the usual chapter shape", async () => {
    const seeded: Verse[] = [{ verse: 1, text: "지혜는 어디서 얻으며" }];
    const res = await request(appWith(echo, async ref => (ref.book === "job" && ref.chapter === 28 ? seeded : null)))
      .get("/api/v1/bible/kor-korean/books/job/chapters/28").expect(200);
    expect(res.body).to.deep.equal({ version: "kor-korean", book: "job", chapter: 28, verses: seeded });
    expect(res.headers["cache-control"]).to.equal("no-cache");
    const verse = await request(appWith(echo, async () => seeded)).get("/api/v1/bible/kor-korean/books/job/chapters/28/verses/1").expect(200);
    expect(verse.body).to.deep.equal({ version: "kor-korean", book: "job", chapter: 28, verse: 1, text: "지혜는 어디서 얻으며" });
  });

  type Key = { version: string; book: string; chapter: number };
  const keyOf = (ref: Key) => `${ref.version}/${ref.book}/${ref.chapter}`;

  /** An in-memory bible_chapters table, a provider that records its calls, and the reader over both. */
  function readerWith(seed: [Key, Verse[]][], provider: (ref: ChapterRef) => Promise<Verse[]> = async () => []) {
    const rows = new Map<string, Verse[]>(seed.map(([ref, verses]) => [keyOf(ref), verses]));
    const saved: Key[] = [];
    const fetched: Key[] = [];
    const koreanRead: Key[] = [];
    const read = createChapterReader(
      {
        find: async ref => rows.get(keyOf(ref)) ?? null,
        save: async (ref, verses) => {
          saved.push(ref);
          rows.set(keyOf(ref), verses);
        },
      },
      async ref => {
        fetched.push(ref);
        return provider(ref);
      },
      {
        readChapter: async (ref: Key) => {
          koreanRead.push(ref);
          return [{ verse: 1, text: "태초에" }];
        },
      } as never,
    );
    return { read, rows, saved, fetched, koreanRead };
  }

  it("fall back to a published translation: English and Taglish to en-asv, Korean to kor-korean", () => {
    expect(seededTranslations.map(t => [t.id, t.fallback])).to.deep.equal([
      ["en-draft", "en-asv"],
      ["ko-draft", "kor-korean"],
      ["tl-draft", "en-asv"],
    ]);
    for (const translation of seededTranslations) {
      expect(findTranslation(translation.fallback!), translation.id).to.not.equal(undefined);
    }
  });

  it("serve a seeded chapter from its rows and never ask the provider", async () => {
    const seeded: Verse[] = [{ verse: 1, text: "Seeded" }];
    const { read, fetched, saved } = readerWith([[{ version: "en-draft", book: "job", chapter: 28 }, seeded]]);
    expect(await read({ version: "en-draft", book: "job", chapter: 28 })).to.deep.equal(seeded);
    expect(fetched).to.deep.equal([]);
    expect(saved).to.deep.equal([]);
  });

  it("serve a chapter that was not seeded from the fallback's saved rows, without asking the provider", async () => {
    const asv: Verse[] = [{ verse: 1, text: "In the beginning" }];
    const { read, fetched, saved } = readerWith([[{ version: "en-asv", book: "genesis", chapter: 1 }, asv]]);
    expect(await read({ version: "en-draft", book: "genesis", chapter: 1 })).to.deep.equal(asv);
    expect(await read({ version: "tl-draft", book: "genesis", chapter: 1 })).to.deep.equal(asv);
    expect(fetched).to.deep.equal([]);
    expect(saved).to.deep.equal([]);
  });

  it("fetch a chapter nobody saved from the provider, save it under the fallback's id, and read the database next time", async () => {
    const asv: Verse[] = [{ verse: 1, text: "There was a man in the land of Uz" }];
    const { read, fetched, saved, rows } = readerWith([], async () => asv);
    expect(await read({ version: "en-draft", book: "job", chapter: 1 })).to.deep.equal(asv);
    expect(fetched).to.deep.equal([{ version: "en-asv", book: "job", chapter: 1 }]);
    expect(saved).to.deep.equal([{ version: "en-asv", book: "job", chapter: 1 }]);
    // Nothing is written under the draft's id, so only the seeder writes draft rows.
    expect(rows.has("en-draft/job/1")).to.equal(false);

    expect(await read({ version: "tl-draft", book: "job", chapter: 1 })).to.deep.equal(asv);
    expect(fetched).to.have.length(1);
  });

  it("read Korean chapters that were not seeded from the provisioned Korean text", async () => {
    const { read, fetched, koreanRead } = readerWith([]);
    expect(await read({ version: "ko-draft", book: "genesis", chapter: 1 })).to.deep.equal([{ verse: 1, text: "태초에" }]);
    expect(koreanRead).to.deep.equal([{ version: "kor-korean", book: "genesis", chapter: 1 }]);
    expect(fetched).to.deep.equal([]);
  });

  it("send readers the fallback text in the usual chapter shape, under the seeded translation's id", async () => {
    const asv: Verse[] = [{ verse: 1, text: "There was a man in the land of Uz" }];
    const { read } = readerWith([], async () => asv);
    const res = await request(appWith(read)).get("/api/v1/bible/tl-draft/books/job/chapters/1").expect(200);
    expect(res.body).to.deep.equal({ version: "tl-draft", book: "job", chapter: 1, verses: asv });
    expect(res.headers["cache-control"]).to.equal("no-cache");
  });

  it("override English chapters with our seeded text, and leave the rest to ASV", async () => {
    const ours: Verse[] = [{ verse: 1, text: "Surely there is a mine for silver" }];
    const asv: Verse[] = [{ verse: 1, text: "There was a man in the land of Uz" }];
    const { read, fetched, saved } = readerWith([[{ version: "en-draft", book: "job", chapter: 28 }, ours]], async () => asv);
    expect(await read({ version: "en-asv", book: "job", chapter: 28 })).to.deep.equal(ours);
    expect(fetched).to.deep.equal([]);
    expect(await read({ version: "en-asv", book: "job", chapter: 1 })).to.deep.equal(asv);
    expect(fetched).to.deep.equal([{ version: "en-asv", book: "job", chapter: 1 }]);
    expect(saved).to.deep.equal([{ version: "en-asv", book: "job", chapter: 1 }]);
    // Other translations never look for seeded text.
    expect(await read({ version: "es-bes", book: "job", chapter: 28 })).to.deep.equal(asv);
  });

  it("override Korean chapters with our seeded text in reads (voice-overs, downloads), and leave the rest to KRV", async () => {
    const ours: Verse[] = [{ verse: 1, text: "은을 캐는 광산이 있고" }];
    const { read, koreanRead } = readerWith([[{ version: "ko-draft", book: "job", chapter: 28 }, ours]]);
    expect(await read({ version: "kor-korean", book: "job", chapter: 28 })).to.deep.equal(ours);
    expect(koreanRead).to.deep.equal([]);
    expect(await read({ version: "kor-korean", book: "job", chapter: 1 })).to.deep.equal([{ verse: 1, text: "태초에" }]);
    expect(koreanRead).to.deep.equal([{ version: "kor-korean", book: "job", chapter: 1 }]);
  });

  it("answer 404 when the fallback does not have the chapter either", async () => {
    const { read } = readerWith([], async () => {
      throw new ScriptureError(404, "Chapter not found.");
    });
    try {
      await read({ version: "en-draft", book: "job", chapter: 1 });
      expect.fail("expected a 404");
    } catch (error) {
      expect(error).to.be.instanceOf(ScriptureError);
      expect((error as ScriptureError).status).to.equal(404);
    }
  });
});

describe("Draft access", () => {
  const token = (sub: string) => `Bearer ${jwt.sign({ sub }, process.env.ACCESS_TOKEN_SECRET as string)}`;
  const access = createDraftAccess(async id => (id === "admin-id" ? ["admin"] : id === "mod-id" ? ["moderator"] : []));
  const req = (authorization?: string) => ({ headers: authorization ? { authorization } : {} }) as unknown as Request;

  it("lets admins and moderators see drafts", async () => {
    expect(await access(req(token("admin-id")))).to.equal(true);
    expect(await access(req(token("mod-id")))).to.equal(true);
  });

  it("treats readers, anonymous requests and bad or expired tokens as readers, never as errors", async () => {
    expect(await access(req(token("reader-id")))).to.equal(false);
    expect(await access(req())).to.equal(false);
    expect(await access(req("Bearer not-a-token"))).to.equal(false);
    expect(await access(req("Basic abc"))).to.equal(false);
    const expired = jwt.sign({ sub: "admin-id", exp: Math.floor(Date.now() / 1000) - 60 }, process.env.ACCESS_TOKEN_SECRET as string);
    expect(await access(req(`Bearer ${expired}`))).to.equal(false);
  });
});
