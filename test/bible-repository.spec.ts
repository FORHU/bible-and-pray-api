import { expect } from "chai";
import { describe, it } from "mocha";
import type { PrismaClient } from "@prisma/client";
import { revision } from "../src/models/bible.model";
import { createChapterRepository } from "../src/repositories/bible.repository";

describe("Bible chapter repository revisions", () => {
  it("uses the original revision for existing translation reads and writes", async () => {
    const reads: unknown[] = [];
    const writes: unknown[] = [];
    const delegate = {
      findUnique: async (args: unknown) => { reads.push(args); return { verses: [] }; },
      createMany: async (args: unknown) => { writes.push(args); return { count: 1 }; },
    } as unknown as PrismaClient["bibleChapter"];
    const repository = createChapterRepository(delegate);
    const ref = { version: "en-asv", book: "genesis", chapter: 1 };
    await repository.find(ref);
    await repository.save(ref, [{ verse: 1, text: "text" }]);
    expect(reads[0]).to.deep.equal({
      where: { revision_version_book_chapter: { revision, ...ref } },
      select: { verses: true },
    });
    expect(writes[0]).to.deep.equal({
      data: [{ revision, ...ref, verses: [{ verse: 1, text: "text" }] }],
      skipDuplicates: true,
    });
  });

  it("allows the importer to write under its explicit source revision", async () => {
    let write: unknown;
    const delegate = {
      findUnique: async () => null,
      createMany: async (args: unknown) => { write = args; return { count: 1 }; },
    } as unknown as PrismaClient["bibleChapter"];
    const repository = createChapterRepository(delegate);
    await repository.save(
      { version: "kor-korean", book: "genesis", chapter: 1 },
      [{ verse: 1, text: "태초에" }],
      "sha256:source-hash",
    );
    expect(write).to.deep.equal({
      data: [{ revision: "sha256:source-hash", version: "kor-korean", book: "genesis", chapter: 1, verses: [{ verse: 1, text: "태초에" }] }],
      skipDuplicates: true,
    });
  });
});
