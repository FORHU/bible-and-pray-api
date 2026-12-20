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
  Verse,
} from "../src/models/bible.model";
import { createBibleRouter } from "../src/routes/bible.route";
import { createChapterReader } from "../src/services/bible.service";

process.env.ACCESS_TOKEN_SECRET ||= "test-access-secret";

const STAFF = "Bearer staff";
const staffOnly = async (req: Request) => req.headers.authorization === STAFF;
const echo = async (ref: ChapterRef): Promise<Verse[]> => [{ verse: 1, text: `${ref.version} ${ref.book} ${ref.chapter}` }];

function appWith(read = echo) {
  const app = express();
  app.use("/api/v1/bible", createBibleRouter(read, async () => new Map(), undefined, staffOnly));
  return app;
}

describe("Draft translations", () => {
  it("are seeded English, Korean and Taglish drafts with the 66 books and a draft credit line", () => {
    expect(draftTranslations.map(t => [t.id, t.languageCode, t.source, t.status])).to.deep.equal([
      ["en-draft", "en", "seeded", "draft"],
      ["ko-draft", "ko", "seeded", "draft"],
      ["tl-draft", "tl", "seeded", "draft"],
    ]);
    for (const translation of draftTranslations) {
      expect(translation.books.map(book => book.id)).to.deep.equal(canonicalBooks.map(book => book.id));
      expect(translation.books.every(book => book.name.trim() !== "")).to.equal(true);
      expect(translation.attribution).to.contain("Draft");
      expect(translation.revision).to.match(/^[0-9a-f]{12}$/);
      expect(publicTranslation(translation)).to.include({ status: "draft" });
      expect(publicTranslation(translation)).to.not.have.any.keys("books", "revision");
    }
  });

  it("do not exist for voice-overs, circles, reading history or downloads", () => {
    for (const translation of draftTranslations) {
      expect(findTranslation(translation.id)).to.equal(undefined);
      expect(findTranslationBook(translation.id, "job")).to.equal(undefined);
      expect(findAnyTranslation(translation.id)).to.equal(translation);
    }
  });

  it("stay out of the list for readers and appear after the published ones for staff", async () => {
    const reader = await request(appWith()).get("/api/v1/bible/versions").expect(200);
    expect(reader.body.map((v: { id: string }) => v.id)).to.not.include.members(["en-draft", "ko-draft", "tl-draft"]);
    expect(reader.headers["cache-control"]).to.equal("no-cache");

    const staff = await request(appWith()).get("/api/v1/bible/versions").set("Authorization", STAFF).expect(200);
    const ids = staff.body.map((v: { id: string }) => v.id);
    expect(ids.slice(0, reader.body.length)).to.deep.equal(reader.body.map((v: { id: string }) => v.id));
    expect(ids.slice(reader.body.length)).to.deep.equal(["en-draft", "ko-draft", "tl-draft"]);
    expect(staff.headers["cache-control"]).to.equal("private, no-cache");

    const progress = await request(appWith()).get("/api/v1/bible/versions?includeProgress=true").set("Authorization", STAFF).expect(200);
    expect(progress.body.find((v: { id: string }) => v.id === "tl-draft")).to.include({ voicedVerses: 0 });
  });

  it("answer 404 to readers and serve staff without letting anything cache the text", async () => {
    await request(appWith()).get("/api/v1/bible/ko-draft/books").expect(404);
    await request(appWith()).get("/api/v1/bible/ko-draft/books/job/chapters/28").expect(404);

    const books = await request(appWith()).get("/api/v1/bible/ko-draft/books").set("Authorization", STAFF).expect(200);
    expect(books.body).to.have.length(66);
    expect(books.body.find((b: { id: string }) => b.id === "job")).to.include({ name: "욥기", chapters: 42 });
    expect(books.headers["cache-control"]).to.equal("private, no-store");

    const chapter = await request(appWith()).get("/api/v1/bible/ko-draft/books/job/chapters/28").set("Authorization", STAFF).expect(200);
    expect(chapter.body).to.deep.equal({ version: "ko-draft", book: "job", chapter: 28, verses: [{ verse: 1, text: "ko-draft job 28" }] });
    expect(chapter.headers["cache-control"]).to.equal("private, no-store");

    // Published translations keep their day-long cache.
    const asv = await request(appWith()).get("/api/v1/bible/en-asv/books/job/chapters/28").set("Authorization", STAFF).expect(200);
    expect(asv.headers["cache-control"]).to.equal("public, max-age=86400");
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
    expect(draftTranslations.map(t => [t.id, t.fallback])).to.deep.equal([
      ["en-draft", "en-asv"],
      ["ko-draft", "kor-korean"],
      ["tl-draft", "en-asv"],
    ]);
    for (const translation of draftTranslations) {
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

  it("send staff the fallback text in the usual chapter shape, under the draft's id and uncached", async () => {
    const asv: Verse[] = [{ verse: 1, text: "There was a man in the land of Uz" }];
    const { read } = readerWith([], async () => asv);
    const res = await request(appWith(read)).get("/api/v1/bible/en-draft/books/job/chapters/1").set("Authorization", STAFF).expect(200);
    expect(res.body).to.deep.equal({ version: "en-draft", book: "job", chapter: 1, verses: asv });
    expect(res.headers["cache-control"]).to.equal("private, no-store");
    await request(appWith(read)).get("/api/v1/bible/en-draft/books/job/chapters/1").expect(404);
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
