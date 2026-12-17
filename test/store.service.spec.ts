import { expect } from "chai";
import { describe, it } from "mocha";
import { ChapterRef, Verse } from "../src/models/bible.model";
import { StoreError } from "../src/models/store.model";
import { createStoreService } from "../src/services/store.service";

const readChapter = async (ref: ChapterRef): Promise<Verse[]> => [
  { verse: 1, text: `${ref.book} ${ref.chapter}:1` },
  { verse: 2, text: `${ref.book} ${ref.chapter}:2` },
];

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof StoreError) return error;
    throw error;
  }
  throw new Error("expected a StoreError");
}

describe("Store service", () => {
  let reads: number;
  const store = () =>
    createStoreService({
      readChapter: async ref => {
        reads++;
        return readChapter(ref);
      },
    });

  beforeEach(() => {
    reads = 0;
  });

  it("downloads any book, free, in any translation and as often as you like", async () => {
    const first = await store().download("ruth", "en-asv");
    const again = await store().download("ruth", "de-tkw");

    expect(first.format).to.equal("biblenprayer.book.v1");
    expect(first.book).to.deep.equal({ id: "ruth", name: "Ruth", order: 8, chapters: 4 });
    expect(first.translation.id).to.equal("en-asv");
    expect(first.chapters.map(c => c.chapter)).to.deep.equal([1, 2, 3, 4]);
    expect(first.chapters[0].verses[0]).to.deep.equal({ verse: 1, text: "ruth 1:1" });
    expect(again.book.name).to.equal("Ruth");
    expect(reads).to.equal(8);
  });

  it("refuses a book or translation that does not exist", async () => {
    expect(await rejection(store().download("gospel-of-thomas", "en-asv"))).to.include({ status: 404, code: "not_found" });
    expect(await rejection(store().download("ruth", "xx-none"))).to.include({ status: 404, code: "not_found" });
  });
});
