import { expect } from "chai";
import fs from "fs";
import os from "os";
import path from "path";
import { describe, it } from "mocha";
import { allTranslations, overrideSources } from "../src/models/bible.model";
import { planSeed, readSeedFolder, readSeedRoots, SeedError, seedRevision } from "../src/scripts/admission/bible-seed";

const SEED_ROOT = path.resolve(__dirname, "../prisma/seed/bible");
const OAT_SEED_ROOT = path.resolve(__dirname, "../prisma/seed/oat");

/** A throwaway seed folder holding [files] (path under the root → contents). */
function folder(files: Record<string, unknown>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bible-seed-"));
  for (const [name, contents] of Object.entries(files)) {
    fs.mkdirSync(path.join(root, path.dirname(name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), typeof contents === "string" ? contents : JSON.stringify(contents));
  }
  return root;
}

const chapter = (book: string, number: number, texts: string[]) => ({
  book,
  chapter: number,
  verses: texts.map((text, index) => ({ verse: index + 1, text })),
});

describe("Bible seed files", () => {
  it("match every seeded translation, with the revision each translation declares", () => {
    const plans = planSeed(readSeedRoots({ bibleRoot: SEED_ROOT, oatRoot: OAT_SEED_ROOT }), allTranslations);
    const seeded = allTranslations.filter(translation => translation.source === "seeded").map(translation => translation.id);
    expect(plans.map(plan => plan.id)).to.deep.equal(seeded);
    for (const plan of plans) {
      const refs = plan.chapters.map(item => `${item.book} ${item.chapter}`);
      if (plan.id === "ko-oat") {
        expect(refs).to.include.members(["genesis 1", "genesis 5", "genesis 6", "genesis 10"]);
      } else if (plan.id === "en-oat") {
        expect(refs).to.include.members(["genesis 1", "genesis 5"]);
      } else {
        expect(refs).to.include.members(["job 28", "job 41", "romans 8"]);
      }
    }
  });

  it("keep OAT seed files strictly separated from prisma/seed/bible", () => {
    const valid = readSeedRoots({
      bibleRoot: folder({ "job/28.ko-draft.json": chapter("job", 28, ["a"]) }),
      oatRoot: folder({ "genesis/1.ko-oat.json": chapter("genesis", 1, ["b"]) }),
    });
    expect(valid.map(item => item.translation)).to.deep.equal(["ko-draft", "ko-oat"]);
    expect(() => readSeedRoots({
      bibleRoot: folder({ "genesis/1.ko-oat.json": chapter("genesis", 1, ["b"]) }),
      oatRoot: folder({}),
    })).to.throw(SeedError, "must live in prisma/seed/oat/");
    expect(() => readSeedRoots({
      bibleRoot: folder({}),
      oatRoot: folder({ "job/28.ko-draft.json": chapter("job", 28, ["a"]) }),
    })).to.throw(SeedError, "must live in prisma/seed/bible/");
  });

  it("keep Job 28 at 28 verses, Job 41 at 34 and Romans 8 at 39 in every override source", () => {
    const chapters = readSeedFolder(SEED_ROOT);
    for (const source of overrideSources) {
      const own = chapters.filter(item => item.translation === source.id);
      expect(own.find(item => item.book === "job" && item.chapter === 28)?.verses).to.have.length(28);
      expect(own.find(item => item.book === "job" && item.chapter === 41)?.verses).to.have.length(34);
      expect(own.find(item => item.book === "romans" && item.chapter === 8)?.verses).to.have.length(39);
    }
  });

  it("give the same revision whatever order the files are read in, and a new one when a word changes", () => {
    const a = readSeedFolder(folder({ "job/28.xx-test.json": chapter("job", 28, ["One"]), "job/3.xx-test.json": chapter("job", 3, ["Two"]) }));
    expect(seedRevision(a)).to.equal(seedRevision([...a].reverse()));
    expect(seedRevision(a)).to.match(/^[0-9a-f]{12}$/);
    const b = readSeedFolder(folder({ "job/28.xx-test.json": chapter("job", 28, ["One!"]), "job/3.xx-test.json": chapter("job", 3, ["Two"]) }));
    expect(seedRevision(b)).to.not.equal(seedRevision(a));
  });

  it("refuse files that are in the wrong place or do not say what their name says", () => {
    expect(() => readSeedFolder(folder({ "jacob/1.xx-test.json": chapter("jacob", 1, ["x"]) }))).to.throw(SeedError, "not a canonical book id");
    expect(() => readSeedFolder(folder({ "job/one.xx-test.json": chapter("job", 1, ["x"]) }))).to.throw(SeedError, "expected <chapter>.<translation id>.json");
    expect(() => readSeedFolder(folder({ "job/43.xx-test.json": chapter("job", 43, ["x"]) }))).to.throw(SeedError, "job has 42 chapters");
    expect(() => readSeedFolder(folder({ "job/2.xx-test.json": chapter("job", 3, ["x"]) }))).to.throw(SeedError, "file name says 2");
    expect(() => readSeedFolder(folder({ "job/2.xx-test.json": chapter("romans", 2, ["x"]) }))).to.throw(SeedError, "in the job folder");
    expect(() => readSeedFolder(folder({ "job/2.xx-test.json": "{not json" }))).to.throw(SeedError, "not valid JSON");
  });

  it("refuse missing, empty, padded, unnormalized or marked-up verses", () => {
    const gap = { book: "job", chapter: 1, verses: [{ verse: 1, text: "a" }, { verse: 3, text: "c" }] };
    expect(() => readSeedFolder(folder({ "job/1.xx-test.json": gap }))).to.throw(SeedError, "expected verse 2, found 3");
    expect(() => readSeedFolder(folder({ "job/1.xx-test.json": chapter("job", 1, [" "]) }))).to.throw(SeedError, "has no text");
    expect(() => readSeedFolder(folder({ "job/1.xx-test.json": chapter("job", 1, ["a "]) }))).to.throw(SeedError, "spaces");
    expect(() => readSeedFolder(folder({ "job/1.xx-test.json": chapter("job", 1, ["e\u0301"]) }))).to.throw(SeedError, "NFC");
    expect(() => readSeedFolder(folder({ "job/1.xx-test.json": chapter("job", 1, ["<i>a</i>"]) }))).to.throw(SeedError, "markup");
    expect(() => readSeedFolder(folder({ "job/1.xx-test.json": { ...chapter("job", 1, ["a"]), language: "en" } }))).to.throw(SeedError, "unexpected field");
  });

  it("let a chapter leave out only the verses its source text does not have", () => {
    const verses = (numbers: number[]) => numbers.map(verse => ({ verse, text: `v${verse}` }));
    const upTo = (last: number, skip: number[] = []) =>
      Array.from({ length: last }, (_, index) => index + 1).filter(verse => !skip.includes(verse));
    const matthew17 = { book: "matthew", chapter: 17, verses: verses(upTo(27, [21])) };
    const [read] = readSeedFolder(folder({ "matthew/17.xx-test.json": matthew17 }));
    expect(read.verses.map(item => item.verse)).to.deep.equal(upTo(27, [21]));
    // The verse may also be present, for a source that has it.
    expect(readSeedFolder(folder({ "matthew/17.xx-test.json": { ...matthew17, verses: verses(upTo(27)) } }))[0].verses).to.have.length(27);
    // Any other verse is still required, in that chapter and elsewhere.
    const wrong = { ...matthew17, verses: verses(upTo(27, [20])) };
    expect(() => readSeedFolder(folder({ "matthew/17.xx-test.json": wrong }))).to.throw(SeedError, "expected verse 20, found 21");
    const elsewhere = { book: "matthew", chapter: 16, verses: verses(upTo(28, [21])) };
    expect(() => readSeedFolder(folder({ "matthew/16.xx-test.json": elsewhere }))).to.throw(SeedError, "expected verse 21, found 22");
    const romans16 = { book: "romans", chapter: 16, verses: verses(upTo(27, [24])) };
    expect(readSeedFolder(folder({ "romans/16.xx-test.json": romans16 }))[0].verses.map(item => item.verse)).to.include.members([23, 25]);
  });

  it("refuse files for unknown or unseeded translations, and a revision that does not match", () => {
    const files = readSeedFolder(folder({ "job/1.xx-test.json": chapter("job", 1, ["a"]) }));
    expect(() => planSeed(files, [])).to.throw(SeedError, "xx-test: no translation with this id");
    expect(() => planSeed(files, [{ id: "xx-test", revision: "x" }])).to.throw(SeedError, "not marked source");
    expect(() => planSeed(files, [{ id: "xx-test", source: "seeded", revision: "stale" }])).to.throw(SeedError, `Set revision: "${seedRevision(files)}"`);
    expect(() => planSeed([], [{ id: "xx-test", source: "seeded", revision: "x" }])).to.throw(SeedError, "no seed files");
    expect(planSeed(files, [{ id: "xx-test", source: "seeded", revision: seedRevision(files) }])).to.have.length(1);
  });

  it("reads nothing when the folder does not exist", () => {
    expect(readSeedFolder(path.join(os.tmpdir(), "no-such-bible-seed-folder"))).to.deep.equal([]);
  });
});
