import { expect } from "chai";
import { it } from "mocha";
import { ScriptureError } from "../src/models/bible.model";
import { createReadingService } from "../src/services/reading.service";
import { createUser, describeDb } from "./helpers/db";

async function rejection(promise: Promise<unknown>): Promise<ScriptureError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ScriptureError) return error;
    throw error;
  }
  throw new Error("expected a ScriptureError");
}

describeDb("Reading service", ({ db }) => {
  const service = () => createReadingService({ db });
  const chapter = (book: string, n: number, version = "en-asv") => ({ version, book, chapter: n });

  it("keeps the chapters each reader marked read, by book in Bible order", async () => {
    const ruth = await createUser(db());
    const other = await createUser(db());

    await service().mark(ruth.id, chapter("exodus", 2));
    await service().mark(ruth.id, chapter("genesis", 3));
    const genesis = await service().mark(ruth.id, chapter("genesis", 1));

    expect(genesis).to.deep.equal({ id: "genesis", chapters: [1, 3] });
    expect(await service().progress(ruth.id, "en-asv")).to.deep.equal({
      version: "en-asv",
      books: [
        { id: "genesis", chapters: [1, 3] },
        { id: "exodus", chapters: [2] },
      ],
    });
    expect(await service().progress(other.id, "en-asv")).to.deep.equal({ version: "en-asv", books: [] });
  });

  it("marking a chapter again changes nothing", async () => {
    const ruth = await createUser(db());

    await service().mark(ruth.id, chapter("ruth", 1));
    const again = await service().mark(ruth.id, chapter("ruth", 1));

    expect(again).to.deep.equal({ id: "ruth", chapters: [1] });
    expect(await db().chapterRead.count()).to.equal(1);
  });

  it("unmarks a chapter, and unmarking one that was not read is fine", async () => {
    const ruth = await createUser(db());
    await service().mark(ruth.id, chapter("ruth", 1));
    await service().mark(ruth.id, chapter("ruth", 2));

    expect(await service().unmark(ruth.id, chapter("ruth", 1))).to.deep.equal({ id: "ruth", chapters: [2] });
    expect(await service().unmark(ruth.id, chapter("ruth", 4))).to.deep.equal({ id: "ruth", chapters: [2] });
  });

  it("counts each translation on its own", async () => {
    const ruth = await createUser(db());

    await service().mark(ruth.id, chapter("genesis", 1, "de-tkw"));

    expect(await service().progress(ruth.id, "en-asv")).to.deep.equal({ version: "en-asv", books: [] });
    expect((await service().progress(ruth.id, "de-tkw")).books).to.deep.equal([{ id: "genesis", chapters: [1] }]);
  });

  it("continues to track Korean reading progress by completed chapters", async () => {
    const ruth = await createUser(db());

    await service().mark(ruth.id, chapter("genesis", 1, "kor-korean"));
    await service().mark(ruth.id, chapter("genesis", 2, "kor-korean"));

    expect(await service().progress(ruth.id, "kor-korean")).to.deep.equal({
      version: "kor-korean",
      books: [{ id: "genesis", chapters: [1, 2] }],
    });
  });

  it("refuses books and chapters the translation does not have", async () => {
    const ruth = await createUser(db());

    expect((await rejection(service().mark(ruth.id, chapter("genesis", 51)))).status).to.equal(404);
    expect((await rejection(service().mark(ruth.id, chapter("enoch", 1)))).status).to.equal(404);
    expect((await rejection(service().mark(ruth.id, chapter("genesis", 1, "xx-none")))).status).to.equal(404);
    expect((await rejection(service().progress(ruth.id, "xx-none"))).status).to.equal(404);
    // German Joel has four chapters, English Joel three.
    expect((await rejection(service().mark(ruth.id, chapter("joel", 4)))).status).to.equal(404);
    expect(await service().mark(ruth.id, chapter("joel", 4, "de-tkw"))).to.deep.equal({ id: "joel", chapters: [4] });
    expect(await db().chapterRead.count()).to.equal(1);
  });

  it("forgets a reader's chapters when their account is deleted", async () => {
    const ruth = await createUser(db());
    await service().mark(ruth.id, chapter("jonah", 1));

    await db().user.delete({ where: { id: ruth.id } });

    expect(await db().chapterRead.count()).to.equal(0);
  });
});
