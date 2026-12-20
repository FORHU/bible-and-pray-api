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

  it("read only seeded rows: a chapter that was not seeded is not translated yet, and the provider is never asked", async () => {
    const rows = new Map<string, Verse[]>([[JSON.stringify({ version: "en-draft", book: "job", chapter: 28 }), [{ verse: 1, text: "Seeded" }]]]);
    let fetched = 0;
    const read = createChapterReader(
      { find: async key => rows.get(JSON.stringify(key)) ?? null, save: async () => undefined },
      async () => { fetched++; return []; },
    );
    expect(await read({ version: "en-draft", book: "job", chapter: 28 })).to.deep.equal([{ verse: 1, text: "Seeded" }]);
    try {
      await read({ version: "en-draft", book: "job", chapter: 1 });
      expect.fail("expected a 404");
    } catch (error) {
      expect(error).to.be.instanceOf(ScriptureError);
      expect((error as ScriptureError).status).to.equal(404);
    }
    expect(fetched).to.equal(0);

    const res = await request(appWith(read)).get("/api/v1/bible/en-draft/books/job/chapters/1").set("Authorization", STAFF).expect(404);
    expect(res.body).to.deep.equal({ message: "This chapter is not translated yet." });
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
