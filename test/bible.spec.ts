import { expect } from "chai";
import express from "express";
import { describe, it } from "mocha";
import request from "supertest";
import { ChapterRef, ScriptureError, Verse } from "../src/models/bible.model";
import { createBibleRouter } from "../src/routes/bible.route";
import docs from "../src/routes/bible-docs.route";
import { createChapterReader } from "../src/services/bible.service";

const ref = { version: "en-asv", book: "psalms", chapter: 23 };
const path = "/api/v1/bible/en-asv/books/psalms/chapters/23";
const verses = [{ verse: 1, text: "First verse" }, { verse: 3, text: "Third verse" }];

function storage() {
  const rows = new Map<string, Verse[]>();
  return {
    find: async (key: ChapterRef) => rows.get(JSON.stringify(key)) ?? null,
    save: async (key: ChapterRef, data: Verse[]) => { rows.set(JSON.stringify(key), data); },
  };
}

function appWith(read: ReturnType<typeof createChapterReader>) {
  const app = express();
  app.use("/api/v1/bible", createBibleRouter(read));
  app.use("/api", docs);
  return app;
}

describe("Bible API", () => {
  it("stores a whole chapter on a verse miss, then serves it with the provider offline", async () => {
    const repo = storage();
    let calls = 0;
    const app = appWith(createChapterReader(repo, async () => { calls++; return verses; }));
    const first = await request(app).get(`${path}/verses/3`).expect(200);
    expect(first.body).to.deep.equal({ ...ref, ...verses[1] });
    expect(calls).to.equal(1);
    expect(await repo.find(ref)).to.deep.equal(verses);

    const restarted = appWith(createChapterReader(repo, async () => { throw Error("offline"); }));
    const chapter = await request(restarted).get(path).expect(200);
    expect(chapter.body).to.deep.equal({ ...ref, verses });
    await request(restarted).get(path).set("If-None-Match", chapter.headers.etag).expect(304);
    await request(restarted).get(`${path}/verses/2`).expect(404);
  });

  it("coalesces concurrent misses and retries failed provider reads", async () => {
    const repo = storage();
    let calls = 0;
    const read = createChapterReader(repo, async () => {
      if (++calls === 1) throw new ScriptureError(504, "Scripture provider timed out.");
      return verses;
    });
    await request(appWith(read)).get(path).expect(504);
    expect(await repo.find(ref)).to.equal(null);
    await Promise.all([read(ref), read(ref)]);
    expect(calls).to.equal(2);
  });

  it("requires a successful database write and does not cache a failed save", async () => {
    let saves = 0;
    const repo = storage();
    const app = appWith(createChapterReader({
      find: repo.find,
      save: async (key, data) => {
        if (++saves === 1) throw Error("write failed");
        await repo.save(key, data);
      },
    }, async () => verses));
    await request(app).get(path).expect(500);
    await request(app).get(path).expect(200);
    expect(saves).to.equal(2);
  });

  it("browses the local catalog and rejects unknown or malformed references before reading", async () => {
    const app = appWith(async () => { throw Error("unexpected read"); });
    const versions = await request(app).get("/api/v1/bible/versions").expect(200);
    expect(versions.body[0].id).to.equal("en-asv");
    const books = await request(app).get("/api/v1/bible/en-asv/books").expect(200);
    expect(books.body).to.have.length(66);
    await request(app).get("/api/v1/bible/unknown/books").expect(404);
    await request(app).get(path.replace("psalms", "unknown")).expect(404);
    await request(app).get(path.replace("23", "151")).expect(404);
    await request(app).get(`${path}/verses/0`).expect(400);
    await request(app).get(path.replace("23", "abc")).expect(400);
  });

  it("serves the OpenAPI contract, Swagger UI, and its local scripts", async () => {
    const app = appWith(async () => verses);
    const spec = await request(app).get("/api/openapi.json").expect(200);
    expect(Object.keys(spec.body.paths)).to.have.length(4);
    await request(app).get("/api/docs").expect(200, /swagger-ui-bundle/);
    await request(app).get("/api/docs/init.js").expect(200, /openapi.json/);
    await request(app).get("/api/docs/swagger-ui-bundle.js").expect(200);
  });
});
