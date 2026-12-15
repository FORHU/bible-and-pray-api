import { expect } from "chai";
import fs from "fs";
import { before, beforeEach, afterEach, describe, it } from "mocha";
import { describeDb } from "./helpers/db";
import { koreanChapters } from "../src/scripts/admission/osis";
import { validateKoreanCrosswalk } from "../src/scripts/admission/korean-canonical-crosswalk";
import {
  provisionVerifiedKoreanChapters,
  KOREAN_SOURCE_COMMIT,
  KOREAN_SOURCE_SIZE,
  KOREAN_SOURCE_SHA256,
  KOREAN_SOURCE_URL,
  KOREAN_TRANSLATION_ID,
  parseVerifiedKoreanSource,
} from "../src/scripts/admission/korean-import";
import { koreanImportTestDatabaseUrl } from "../src/scripts/admission/korean-import-target";
import type { VerifiedKoreanCorpus } from "../src/scripts/admission/korean-import";
import { createKoreanProvisioningRepository } from "../src/repositories/korean-provisioning.repository";
import {
  koreanProvisioningDatabaseUrl,
  parseKoreanProvisionArguments,
  provisionKoreanSourceBytes,
} from "../src/scripts/provision-korean";

const pinnedSourcePath = process.env.KOREAN_OSIS_TEST_FILE;
const requiresPinnedSource = /^(1|true)$/i.test(process.env.CI ?? "") ||
  process.env.KOREAN_OSIS_REQUIRE_REAL_SOURCE === "1";
if (requiresPinnedSource && !pinnedSourcePath) {
  throw new Error("KOREAN_OSIS_TEST_FILE is required for Korean release verification.");
}
const realSourceTest = pinnedSourcePath ? it : it.skip;

function pinnedCorpus(): VerifiedKoreanCorpus {
  if (!pinnedSourcePath) throw new Error("KOREAN_OSIS_TEST_FILE is required for this test.");
  return parseVerifiedKoreanSource(fs.readFileSync(pinnedSourcePath));
}

const databaseKey = { version: KOREAN_TRANSLATION_ID, revision: KOREAN_SOURCE_COMMIT };
const sentinelKey = { version: "en-asv", revision: "provisioning-test-sentinel" };
const otherRevisionKey = { version: KOREAN_TRANSLATION_ID, revision: "other-korean-revision" };

describe("Korean KRV production provisioning preflight", () => {
  it("does not reach the database repository when pinned-source verification fails", async () => {
    let repositoryFactoryCalls = 0;
    try {
      await provisionKoreanSourceBytes(Buffer.from("not the pinned source"), async () => {
        repositoryFactoryCalls++;
        throw new Error("repository must not be created");
      });
      throw new Error("expected source verification to fail");
    } catch (error) {
      expect((error as Error).message).to.contain("size mismatch");
    }
    expect(repositoryFactoryCalls).to.equal(0);
  });

  it("rejects an unverified corpus before calling its provisioner", async () => {
    let provisionCalls = 0;
    const unverified = {
      revision: KOREAN_SOURCE_COMMIT,
      sha256: KOREAN_SOURCE_SHA256,
      verses: [{ book: "genesis", chapter: 1, verse: 1, text: "invented" }],
    } as unknown as VerifiedKoreanCorpus;

    try {
      await provisionVerifiedKoreanChapters(unverified, {
        provision: async () => {
          provisionCalls++;
          return { status: "provisioned", chapters: 1, verses: 1, insertedChapters: 1 };
        },
      });
      throw new Error("expected unverified corpus to be rejected");
    } catch (error) {
      expect((error as Error).message).to.contain("not verified");
    }
    expect(provisionCalls).to.equal(0);
  });

  it("rejects a forged non-pinned revision before calling its provisioner", async () => {
    let provisionCalls = 0;
    const wrongRevision = {
      revision: "another-revision",
      sha256: KOREAN_SOURCE_SHA256,
      verses: [],
    } as unknown as VerifiedKoreanCorpus;
    try {
      await provisionVerifiedKoreanChapters(wrongRevision, {
        provision: async () => {
          provisionCalls++;
          return { status: "provisioned", chapters: 1, verses: 1, insertedChapters: 1 };
        },
      });
      throw new Error("expected revision mismatch to be rejected");
    } catch (error) {
      expect((error as Error).message).to.contain("pinned KRV revision");
    }
    expect(provisionCalls).to.equal(0);
  });

  it("accepts only a local source artifact and an explicit database target", () => {
    expect(parseKoreanProvisionArguments(["source.xml", "--target", "test", "--apply"]))
      .to.deep.equal({ sourcePath: "source.xml", target: "test", apply: true });
    expect(() => parseKoreanProvisionArguments([
      KOREAN_SOURCE_URL, "--target", "test", "--apply",
    ])).to.throw("local copy");
    expect(() => parseKoreanProvisionArguments(["source.xml", "--revision", KOREAN_SOURCE_COMMIT, "--target", "test", "--apply"]))
      .to.throw("Unsupported");
    expect(() => parseKoreanProvisionArguments(["source.xml", "--target", "test"]))
      .to.throw("--apply");
  });

  it("retains the existing test-database guard for provisioning tests", () => {
    const safe = "postgresql://user:password@localhost:55433/bible_and_pray_test?schema=public";
    expect(koreanImportTestDatabaseUrl({
      testDatabaseUrl: safe,
      developmentDatabaseUrl: "postgresql://user:password@localhost:55432/bible_and_pray?schema=public",
      nodeEnv: "test",
    })).to.equal(safe);
    expect(() => koreanImportTestDatabaseUrl({
      testDatabaseUrl: safe,
      developmentDatabaseUrl: safe,
      nodeEnv: "test",
    })).to.throw("different database");
    expect(() => koreanImportTestDatabaseUrl({ testDatabaseUrl: safe, nodeEnv: "production" }))
      .to.throw("disabled");
  });

  it("applies strict PostgreSQL target validation to test provisioning URLs", () => {
    const safe = "postgresql://user:password@localhost:55433/bible_and_pray_test?schema=public&sslmode=require";
    const env = {
      testDatabaseUrl: safe,
      databaseUrl: "postgresql://user:password@localhost:55432/bible_and_pray?schema=public",
      nodeEnv: "test",
    };

    expect(koreanProvisioningDatabaseUrl("test", env)).to.equal(safe);
    expect(() => koreanProvisioningDatabaseUrl("test", {
      ...env,
      testDatabaseUrl: "postgresql://user:password@localhost:55433/bible_and_pray_test?host=/var/run/postgresql",
    })).to.throw();
    for (const parameter of ["HOST", "hOsT", "%48oSt"]) {
      expect(() => koreanProvisioningDatabaseUrl("test", {
        ...env,
        testDatabaseUrl: `postgresql://user:password@localhost:55433/bible_and_pray_test?${parameter}=socket-path`,
      }), parameter).to.throw();
    }
    for (const parameter of ["hostaddr", "port", "dbname", "database", "service", "target_session_attrs", "options"]) {
      expect(() => koreanProvisioningDatabaseUrl("test", {
        ...env,
        testDatabaseUrl: `postgresql://user:password@localhost:55433/bible_and_pray_test?${parameter}=value`,
      }), parameter).to.throw();
    }
    expect(() => koreanProvisioningDatabaseUrl("test", {
      ...env,
      testDatabaseUrl: safe,
      databaseUrl: "postgresql://user:password@localhost:55433/bible_and_pray_test?host=/var/run/postgresql",
    })).to.throw();
    expect(() => koreanProvisioningDatabaseUrl("test", {
      ...env,
      testDatabaseUrl: "postgresql://user:password@localhost:5432/bible_and_pray_test?schema=public",
      databaseUrl: "postgresql://user:password@127.0.0.1/bible_and_pray_test?schema=other",
    })).to.throw("same database");
  });

  it("requires explicit production confirmation without printing or accepting credentials as arguments", () => {
    const databaseUrl = "postgresql://user:secret@db.example.invalid/bible_and_pray";
    expect(() => koreanProvisioningDatabaseUrl("database", { databaseUrl, nodeEnv: "test" }))
      .to.throw("NODE_ENV=production");
    expect(() => koreanProvisioningDatabaseUrl("database", { databaseUrl }))
      .to.throw("NODE_ENV=production");
    expect(() => koreanProvisioningDatabaseUrl("database", { databaseUrl, nodeEnv: "production" }))
      .to.throw("KOREAN_PROVISION_CONFIRMATION");
    expect(koreanProvisioningDatabaseUrl("database", {
      databaseUrl,
      testDatabaseUrl: "postgresql://test:secret@localhost:5432/bible_and_pray_test",
      nodeEnv: "production",
      confirmation: `${KOREAN_TRANSLATION_ID}@${KOREAN_SOURCE_COMMIT}`,
    })).to.equal(databaseUrl);

    const confirmation = `${KOREAN_TRANSLATION_ID}@${KOREAN_SOURCE_COMMIT}`;
    expect(() => koreanProvisioningDatabaseUrl("database", {
      databaseUrl,
      testDatabaseUrl: databaseUrl,
      nodeEnv: "production",
      confirmation,
    })).to.throw("same database");
    expect(() => koreanProvisioningDatabaseUrl("database", {
      databaseUrl: "postgresql://user:secret@db.example.invalid:5432/bible_and_pray",
      testDatabaseUrl: "postgresql://other:secret@DB.EXAMPLE.INVALID/bible_and_pray?schema=other",
      nodeEnv: "production",
      confirmation,
    })).to.throw("same database");
    expect(() => koreanProvisioningDatabaseUrl("database", {
      databaseUrl: "postgresql://user:secret@db.example.invalid./bible_and_pray",
      testDatabaseUrl: "postgresql://other:secret@db.example.invalid/bible_and_pray",
      nodeEnv: "production",
      confirmation,
    })).to.throw("same database");
    expect(() => koreanProvisioningDatabaseUrl("database", {
      databaseUrl: "postgresql://user:secret@db.example.invalid/bible_and_pray_test",
      nodeEnv: "production",
      confirmation,
    })).to.throw("test database");
    expect(() => koreanProvisioningDatabaseUrl("database", {
      testDatabaseUrl: "postgresql://test:secret@localhost:5432/bible_and_pray_test",
      nodeEnv: "production",
      confirmation,
    })).to.throw("DATABASE_URL");
    expect(() => koreanProvisioningDatabaseUrl("database", {
      databaseUrl: "not-a-database-url",
      nodeEnv: "production",
      confirmation,
    })).to.throw("valid PostgreSQL URL");
    expect(() => koreanProvisioningDatabaseUrl("database", {
      databaseUrl: "postgresql://user:secret@db.example.invalid/bible_and_pray?host=other.example.invalid",
      nodeEnv: "production",
      confirmation,
    })).to.throw("ambiguous PostgreSQL target options");
    expect(() => koreanProvisioningDatabaseUrl("database", {
      databaseUrl,
      testDatabaseUrl: "not-a-database-url",
      nodeEnv: "production",
      confirmation,
    })).to.throw("TEST_DATABASE_URL");
    expect(() => koreanProvisioningDatabaseUrl("database", {
      databaseUrl,
      testDatabaseUrl: " ",
      nodeEnv: "production",
      confirmation,
    })).to.throw("ambiguous target");
  });

  it("rejects multi-host targets and case-insensitive or encoded host overrides", () => {
    const confirmation = `${KOREAN_TRANSLATION_ID}@${KOREAN_SOURCE_COMMIT}`;
    const testDatabaseUrl = "postgresql://test:secret@host2.example.invalid/bible_and_pray_test";
    const ambiguousDatabaseUrls = [
      "postgresql://user:secret@host1.example.invalid,host2.example.invalid/bible_and_pray",
      "postgresql://user:secret@host2.example.invalid,host1.example.invalid/bible_and_pray",
      "postgresql://user:secret@host1.example.invalid%2Chost2.example.invalid/bible_and_pray",
      "postgresql://user:secret@db.example.invalid/bible_and_pray?HOST=host2.example.invalid",
      "postgresql://user:secret@db.example.invalid/bible_and_pray?hOsT=host2.example.invalid",
      "postgresql://user:secret@db.example.invalid/bible_and_pray?%48oSt=host2.example.invalid",
      "postgresql://user:secret@db.example.invalid/bible_and_pray?host=host1.example.invalid%2Chost2.example.invalid",
      "postgresql://user:secret@db.example.invalid/bible_and_pray?schema=public&SCHEMA=other",
      "postgresql://user:secret@db.example.invalid/bible_and_pray?schema=public#host=host2.example.invalid",
    ];

    for (const databaseUrl of ambiguousDatabaseUrls) {
      expect(() => koreanProvisioningDatabaseUrl("database", {
        databaseUrl,
        testDatabaseUrl,
        nodeEnv: "production",
        confirmation,
      }), databaseUrl).to.throw();
    }
  });

  it("rejects 0.0.0.0 and prevents localhost alias bypasses in either URL order", () => {
    const confirmation = `${KOREAN_TRANSLATION_ID}@${KOREAN_SOURCE_COMMIT}`;
    const productionEnvironment = (databaseHost: string, testHost: string) => ({
      databaseUrl: `postgresql://user:secret@${databaseHost.includes(":") ? `[${databaseHost}]` : databaseHost}:5432/bible_and_pray`,
      testDatabaseUrl: `postgresql://test:secret@${testHost.includes(":") ? `[${testHost}]` : testHost}:5432/bible_and_pray`,
      nodeEnv: "production",
      confirmation,
    });

    for (const [databaseHost, testHost] of [
      ["localhost", "0.0.0.0"],
      ["0.0.0.0", "localhost"],
    ]) {
      expect(() => koreanProvisioningDatabaseUrl("database", productionEnvironment(databaseHost, testHost)))
        .to.throw("unspecified IPv4 address");
    }

    expect(() => koreanProvisioningDatabaseUrl("test", {
      testDatabaseUrl: "postgresql://test:secret@0.0.0.0:5432/bible_and_pray_test",
      databaseUrl: "postgresql://user:secret@localhost:5432/bible_and_pray",
      nodeEnv: "test",
    })).to.throw();

    for (const [databaseHost, testHost] of [
      ["localhost", "127.0.0.1"],
      ["127.0.0.1", "localhost"],
      ["localhost", "::1"],
      ["::1", "localhost"],
    ]) {
      expect(() => koreanProvisioningDatabaseUrl("database", productionEnvironment(databaseHost, testHost)))
        .to.throw("same database");
    }
  });

  it("rejects noncanonical numeric IPv4 hosts in both target paths", () => {
    const confirmation = `${KOREAN_TRANSLATION_ID}@${KOREAN_SOURCE_COMMIT}`;
    const ambiguousNumericHosts = [
      "127.1",
      "0x7f000001",
      "2130706433",
      "0X7F000001",
      "127.1.",
    ];
    const productionEnvironment = (databaseHost: string, testHost: string) => ({
      databaseUrl: `postgresql://user:secret@${databaseHost}:5432/bible_and_pray`,
      testDatabaseUrl: `postgresql://test:secret@${testHost}:5432/bible_and_pray`,
      nodeEnv: "production",
      confirmation,
    });

    for (const host of ambiguousNumericHosts) {
      for (const [databaseHost, testHost] of [["localhost", host], [host, "localhost"]]) {
        expect(() => koreanProvisioningDatabaseUrl("database", productionEnvironment(databaseHost, testHost)), host)
          .to.throw("canonical dotted-decimal IPv4");
      }

      expect(() => koreanProvisioningDatabaseUrl("test", {
        testDatabaseUrl: "postgresql://test:secret@localhost:55433/bible_and_pray_test",
        databaseUrl: `postgresql://user:secret@${host}:5432/bible_and_pray`,
        nodeEnv: "test",
      }), host).to.throw("canonical dotted-decimal IPv4");

      expect(() => koreanProvisioningDatabaseUrl("test", {
        testDatabaseUrl: `postgresql://test:secret@${host}:55433/bible_and_pray_test`,
        databaseUrl: "postgresql://user:secret@localhost:5432/bible_and_pray",
        nodeEnv: "test",
      }), host).to.throw();
    }

    expect(() => koreanProvisioningDatabaseUrl("database", productionEnvironment("localhost", "127%2e1")))
      .to.throw();
    expect(() => koreanProvisioningDatabaseUrl("test", {
      testDatabaseUrl: "postgresql://test:secret@localhost:55433/bible_and_pray_test",
      databaseUrl: "postgresql://user:secret@127%2e1:5432/bible_and_pray",
      nodeEnv: "test",
    })).to.throw();
    expect(() => koreanProvisioningDatabaseUrl("database", productionEnvironment("localhost", "127.1..")))
      .to.throw();
    expect(() => koreanProvisioningDatabaseUrl("test", {
      testDatabaseUrl: "postgresql://test:secret@127.1..:55433/bible_and_pray_test",
      databaseUrl: "postgresql://user:secret@localhost:5432/bible_and_pray",
      nodeEnv: "test",
    })).to.throw();
  });

  it("preserves canonical IPv4 and IPv6 loopback targets while normalizing equivalent trailing dots", () => {
    const confirmation = `${KOREAN_TRANSLATION_ID}@${KOREAN_SOURCE_COMMIT}`;
    const databaseUrl = "postgresql://user:secret@127.0.0.1:5432/bible_and_pray";
    expect(koreanProvisioningDatabaseUrl("database", {
      databaseUrl,
      testDatabaseUrl: "postgresql://test:secret@localhost:55433/bible_and_pray_test",
      nodeEnv: "production",
      confirmation,
    })).to.equal(databaseUrl);

    const testIpv4Url = "postgresql://test:secret@127.0.0.1:55433/bible_and_pray_test";
    expect(koreanProvisioningDatabaseUrl("test", {
      testDatabaseUrl: testIpv4Url,
      databaseUrl: "postgresql://user:secret@localhost:5432/bible_and_pray",
      nodeEnv: "test",
    })).to.equal(testIpv4Url);

    const testIpv6Url = "postgresql://test:secret@[::1]:55433/bible_and_pray_test";
    expect(koreanProvisioningDatabaseUrl("test", {
      testDatabaseUrl: testIpv6Url,
      databaseUrl: "postgresql://user:secret@localhost:5432/bible_and_pray",
      nodeEnv: "test",
    })).to.equal(testIpv6Url);

    const sameDatabase = (testHost: string) => koreanProvisioningDatabaseUrl("database", {
      databaseUrl: "postgresql://user:secret@localhost:5432/bible_and_pray",
      testDatabaseUrl: `postgresql://test:secret@${testHost}:5432/bible_and_pray`,
      nodeEnv: "production",
      confirmation,
    });
    expect(() => sameDatabase("127.0.0.1.")).to.throw("same database");
    expect(() => sameDatabase("localhost.")).to.throw("same database");
  });

  it("rejects unsupported PostgreSQL target and session-routing parameters", () => {
    const confirmation = `${KOREAN_TRANSLATION_ID}@${KOREAN_SOURCE_COMMIT}`;
    for (const parameter of ["hostaddr", "port", "dbname", "database", "service", "target_session_attrs", "options"]) {
      expect(() => koreanProvisioningDatabaseUrl("database", {
        databaseUrl: `postgresql://user:secret@db.example.invalid/bible_and_pray?${parameter}=value`,
        nodeEnv: "production",
        confirmation,
      }), parameter).to.throw();
    }
  });

  it("accepts ordinary single-host URLs with normalized casing, default ports, and safe Prisma options", () => {
    const databaseUrl = "postgresql://user:secret@DB.EXAMPLE.INVALID:5432/bible_and_pray?schema=public&sslmode=require";
    expect(koreanProvisioningDatabaseUrl("database", {
      databaseUrl,
      testDatabaseUrl: "postgresql://test:secret@localhost:55432/bible_and_pray_test?schema=public",
      nodeEnv: "production",
      confirmation: `${KOREAN_TRANSLATION_ID}@${KOREAN_SOURCE_COMMIT}`,
    })).to.equal(databaseUrl);
  });

  realSourceTest("verifies the pinned XML, admission inventory, and crosswalk before repository creation", async function () {
    this.timeout(30000);
    const bytes = fs.readFileSync(pinnedSourcePath!);
    expect(bytes.byteLength).to.equal(5_789_781);
    expect(KOREAN_SOURCE_SIZE).to.equal(5_789_781);
    expect(KOREAN_SOURCE_SHA256).to.equal("fa55e0dcd7ee1dd3cced563b1e3108c01c6bd774f095a3e773996c4b0a2e7f24");
    expect(KOREAN_SOURCE_COMMIT).to.equal("68b2745a4373");
    expect(KOREAN_SOURCE_URL).to.equal("https://raw.githubusercontent.com/seven1m/open-bibles/68b2745a4373/kor-korean.osis.xml");

    let factoryCalls = 0;
    const result = await provisionKoreanSourceBytes(bytes, async () => {
      factoryCalls++;
      return {
        provision: async () => ({ status: "provisioned", chapters: 1189, verses: 31085, insertedChapters: 1189 }),
      };
    });
    expect(factoryCalls).to.equal(1);
    expect(result).to.include({
      books: 66,
      chapters: 1189,
      verses: 31085,
      mappedCanonicalReferences: 31091,
      canonicalAbsences: 11,
    });

    const corpus = parseVerifiedKoreanSource(bytes);
    const crosswalk = validateKoreanCrosswalk([...corpus.verses]);
    expect(crosswalk).to.include({ books: 66, chapters: 1189, sourceVerses: 31085, mappedCanonicalReferences: 31091 });
    expect(crosswalk.canonicalAbsences).to.have.length(11);
  });

  it("rejects invalid UTF-8 before creating the repository", async () => {
    const invalidUtf8 = Buffer.alloc(KOREAN_SOURCE_SIZE);
    invalidUtf8[0] = 0xff;
    let factoryCalls = 0;
    try {
      await provisionKoreanSourceBytes(invalidUtf8, async () => {
        factoryCalls++;
        throw new Error("repository must not be created");
      });
      throw new Error("expected UTF-8 rejection");
    } catch (error) {
      expect((error as Error).message).to.contain("valid UTF-8");
    }
    expect(factoryCalls).to.equal(0);
  });

  realSourceTest("rejects fabricated full-corpus rows at the repository write boundary", async function () {
    const chapters = koreanChapters([...pinnedCorpus().verses]);
    chapters[0].verses[0].text += " fabricated";
    let transactionCalls = 0;
    const fakePrisma = {
      $transaction: async () => {
        transactionCalls++;
        throw new Error("unverified data reached the transaction");
      },
    } as never;
    const repository = createKoreanProvisioningRepository(fakePrisma);

    let error: Error | undefined;
    try {
      await repository.provision(chapters as unknown as Parameters<typeof repository.provision>[0]);
    } catch (caught) {
      error = caught as Error;
    }

    expect(error?.message).to.contain("verified pinned KRV source");
    expect(transactionCalls).to.equal(0);
  });
});

describeDb("Korean KRV database provisioning", ({ db }) => {
  let corpus: VerifiedKoreanCorpus;
  let expectedChapters: ReturnType<typeof koreanChapters>;

  before(function () {
    if (!pinnedSourcePath) this.skip();
    this.timeout(30000);
    corpus = pinnedCorpus();
    const crosswalk = validateKoreanCrosswalk([...corpus.verses]);
    expect(crosswalk).to.include({ books: 66, chapters: 1189, sourceVerses: 31085, mappedCanonicalReferences: 31091 });
    expect(crosswalk.canonicalAbsences).to.have.length(11);
    expectedChapters = koreanChapters([...corpus.verses]);
  });

  beforeEach(async () => {
    await db().bibleChapter.deleteMany({ where: databaseKey });
    await db().bibleChapter.deleteMany({ where: sentinelKey });
    await db().bibleChapter.deleteMany({ where: otherRevisionKey });
  });

  afterEach(async () => {
    await db().bibleChapter.deleteMany({ where: databaseKey });
    await db().bibleChapter.deleteMany({ where: sentinelKey });
    await db().bibleChapter.deleteMany({ where: otherRevisionKey });
  });

  it("imports all exact source rows and leaves other translations and revisions unchanged", async function () {
    this.timeout(120000);
    await db().bibleChapter.create({
      data: { ...sentinelKey, book: "genesis", chapter: 1, verses: [{ verse: 1, text: "sentinel" }] },
    });
    await db().bibleChapter.create({
      data: { ...otherRevisionKey, book: "genesis", chapter: 1, verses: [{ verse: 1, text: "other revision" }] },
    });
    const repository = createKoreanProvisioningRepository(db());
    const result = await provisionKoreanSourceBytes(fs.readFileSync(pinnedSourcePath!), async () => repository);
    expect(result).to.deep.equal({
      status: "provisioned",
      books: 66,
      chapters: 1189,
      verses: 31085,
      mappedCanonicalReferences: 31091,
      canonicalAbsences: 11,
      insertedChapters: 1189,
    });

    const stored = await db().bibleChapter.findMany({
      where: databaseKey,
      select: { book: true, chapter: true, verses: true },
    });
    expect(stored).to.have.length(1189);
    const actualByChapter = new Map(stored.map(row => [`${row.book}/${row.chapter}`, row.verses]));
    expect(actualByChapter.size).to.equal(1189);
    let rowCount = 0;
    for (const chapter of expectedChapters) {
      const actual = actualByChapter.get(`${chapter.book}/${chapter.chapter}`);
      expect(actual, `${chapter.book} ${chapter.chapter}`).to.deep.equal(chapter.verses);
      rowCount += chapter.verses.length;
    }
    expect(rowCount).to.equal(31085);
    expect(await db().bibleChapter.findUnique({
      where: { revision_version_book_chapter: { ...sentinelKey, book: "genesis", chapter: 1 } },
      select: { verses: true },
    })).to.deep.equal({ verses: [{ verse: 1, text: "sentinel" }] });
    expect(await db().bibleChapter.findUnique({
      where: { revision_version_book_chapter: { ...otherRevisionKey, book: "genesis", chapter: 1 } },
      select: { verses: true },
    })).to.deep.equal({ verses: [{ verse: 1, text: "other revision" }] });
  });

  it("treats a complete identical retry as a no-op", async function () {
    this.timeout(120000);
    const repository = createKoreanProvisioningRepository(db());
    const first = await provisionVerifiedKoreanChapters(corpus, repository);
    const before = await db().bibleChapter.count({ where: databaseKey });
    const second = await provisionVerifiedKoreanChapters(corpus, repository);
    const after = await db().bibleChapter.count({ where: databaseKey });
    expect(first.insertedChapters).to.equal(1189);
    expect(second).to.deep.equal({ status: "already_provisioned", chapters: 1189, verses: 31085, insertedChapters: 0 });
    expect(after).to.equal(before);
  });

  it("resumes a partial import only when every existing chapter matches exactly", async function () {
    this.timeout(120000);
    const first = expectedChapters[0];
    await db().bibleChapter.create({
      data: { ...databaseKey, book: first.book, chapter: first.chapter, verses: first.verses },
    });
    const result = await provisionVerifiedKoreanChapters(corpus, createKoreanProvisioningRepository(db()));
    expect(result).to.deep.equal({ status: "provisioned", chapters: 1189, verses: 31085, insertedChapters: 1188 });
    expect(await db().bibleChapter.count({ where: databaseKey })).to.equal(1189);
  });

  it("rejects a mismatched existing chapter before inserting or changing any record", async function () {
    this.timeout(120000);
    const first = expectedChapters[0];
    const wrongVerses = [{ verse: first.verses[0].verse, text: `${first.verses[0].text} altered` }];
    await db().bibleChapter.create({
      data: { ...databaseKey, book: first.book, chapter: first.chapter, verses: wrongVerses },
    });
    let error: Error | undefined;
    try {
      await provisionVerifiedKoreanChapters(corpus, createKoreanProvisioningRepository(db()));
    } catch (caught) {
      error = caught as Error;
    }
    expect(error?.message).to.contain("do not exactly match");
    const remaining = await db().bibleChapter.findMany({ where: databaseKey, select: { book: true, chapter: true, verses: true } });
    expect(remaining).to.deep.equal([{ book: first.book, chapter: first.chapter, verses: wrongVerses }]);
  });

  it("rejects unexpected chapter records without adding expected rows", async function () {
    this.timeout(120000);
    const unexpected = { book: "not-a-canonical-book", chapter: 1, verses: [{ verse: 1, text: "sentinel" }] };
    await db().bibleChapter.create({ data: { ...databaseKey, ...unexpected } });
    let error: Error | undefined;
    try {
      await provisionVerifiedKoreanChapters(corpus, createKoreanProvisioningRepository(db()));
    } catch (caught) {
      error = caught as Error;
    }
    expect(error?.message).to.contain("unexpected Korean chapter record");
    expect(await db().bibleChapter.findMany({ where: databaseKey, select: { book: true, chapter: true, verses: true } }))
      .to.deep.equal([unexpected]);
  });

  it("serializes concurrent runs and leaves one complete pinned corpus", async function () {
    this.timeout(120000);
    const repository = createKoreanProvisioningRepository(db());
    const results = await Promise.all([
      provisionVerifiedKoreanChapters(corpus, repository),
      provisionVerifiedKoreanChapters(corpus, repository),
    ]);
    expect(results.map(result => result.insertedChapters).sort((a, b) => a - b)).to.deep.equal([0, 1189]);
    expect(await db().bibleChapter.count({ where: databaseKey })).to.equal(1189);
  });

  it("rolls back inserted chapters when post-write verification fails", async function () {
    this.timeout(120000);
    let pinnedFindManyCalls = 0;
    const failingReadbackClient = db().$extends({
      query: {
        bibleChapter: {
          async findMany({ args, query }) {
            const rows = await query(args);
            if (args.where?.version === databaseKey.version && args.where.revision === databaseKey.revision) {
              pinnedFindManyCalls++;
              if (pinnedFindManyCalls === 2 && rows.length > 0) {
                return rows.map((row, index) => index === 0
                  ? { ...row, verses: [{ verse: 1, text: "injected post-write verification failure" }] }
                  : row);
              }
            }
            return rows;
          },
        },
      },
    });
    const repository = createKoreanProvisioningRepository(failingReadbackClient as never);

    let error: Error | undefined;
    try {
      await provisionVerifiedKoreanChapters(corpus, repository);
    } catch (caught) {
      error = caught as Error;
    }

    expect(error?.message).to.contain("do not exactly match");
    expect(pinnedFindManyCalls).to.equal(2);
    expect(await db().bibleChapter.count({ where: databaseKey })).to.equal(0);
  });
});
