import fs from "fs";
import { expect } from "chai";
import { describe, it } from "mocha";
import { canonicalBooks, publicTranslation, translations } from "../src/models/bible.model";
import korKorean from "../src/models/translations/kor-korean";
import { KRV_ATTRIBUTION } from "../src/models/translations/kor-korean-rights";
import {
  importKoreanChapters,
  KOREAN_SOURCE_COMMIT,
  KOREAN_SOURCE_SHA256,
  KOREAN_SOURCE_SIZE,
  KOREAN_SOURCE_URL,
  koreanTranslationMeta,
  parseVerifiedKoreanSource,
  registerKoreanCatalogue,
  renderKoreanTranslation,
  verifyKoreanSource,
} from "../src/scripts/admission/korean-import";
import type { VerifiedKoreanCorpus } from "../src/scripts/admission/korean-import";
import { koreanChapters, parseOsis } from "../src/scripts/admission/osis";
import { koreanImportTestDatabaseUrl } from "../src/scripts/admission/korean-import-target";
import { createKoreanCanonicalCrosswalkIndex } from "../src/models/translations/korean-canonical-crosswalk";

const pinnedSourcePath = process.env.KOREAN_OSIS_TEST_FILE;
const requiresPinnedSource = /^(1|true)$/i.test(process.env.CI ?? "") ||
  process.env.KOREAN_OSIS_REQUIRE_REAL_SOURCE === "1";
if (requiresPinnedSource && !pinnedSourcePath) {
  throw new Error("KOREAN_OSIS_TEST_FILE is required for Korean release verification.");
}
const realSourceTest = pinnedSourcePath ? it : it.skip;

async function rejectionOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error("Expected the import to reject.");
}

describe("Korean translation importer", () => {
  it("uses the approved KBS text-rights wording consistently in generated metadata", () => {
    expect(KRV_ATTRIBUTION).to.equal(
      "Korean Revised Version (개역한글판), Korean Bible Society, 1961. The Korean Bible Society states that the economic copyright term for this edition expired on December 31, 2011, and that it may be used without copyright permission fees, subject to attribution and preservation of the original text. This records the Korean Bible Society’s stated position and does not represent unrestricted rights clearance in every territory. Separate review remains for distribution in the Philippines, the United States, and other jurisdictions. This statement concerns Bible text only. Rights for user-recorded audio, audio storage and processing, private downloads, paid services, and public sharing remain a separate workstream.",
    );
    expect(korKorean.attribution).to.equal(
      `${KRV_ATTRIBUTION} Pinned source: ${KOREAN_SOURCE_URL} (revision ${KOREAN_SOURCE_COMMIT}; SHA-256 ${KOREAN_SOURCE_SHA256}).`,
    );
    expect(korKorean.attribution).not.to.include("independent rights confirmation is required");
  });

  it("checks the exact pinned source size, checksum, revision, and URL", () => {
    expect(KOREAN_SOURCE_SIZE).to.equal(5_789_781);
    expect(KOREAN_SOURCE_COMMIT).to.equal("68b2745a4373");
    expect(KOREAN_SOURCE_SHA256).to.equal("fa55e0dcd7ee1dd3cced563b1e3108c01c6bd774f095a3e773996c4b0a2e7f24");
    expect(KOREAN_SOURCE_URL).to.equal(
      "https://raw.githubusercontent.com/seven1m/open-bibles/68b2745a4373/kor-korean.osis.xml",
    );
    expect(() => verifyKoreanSource(Buffer.from("wrong source", "utf8"))).to.throw("size mismatch");
    expect(() => verifyKoreanSource(Buffer.alloc(KOREAN_SOURCE_SIZE))).to.throw("SHA-256 mismatch");
  });

  it("rejects invalid UTF-8, even when the source has the expected byte size", () => {
    const invalidUtf8 = Buffer.alloc(KOREAN_SOURCE_SIZE);
    invalidUtf8[0] = 0xff;
    expect(() => parseVerifiedKoreanSource(invalidUtf8)).to.throw("valid UTF-8");
  });

  it("rejects arbitrary content and non-pinned revisions at the import boundary", async () => {
    const writes: unknown[] = [];
    const repository = {
      save: async (...args: unknown[]) => { writes.push(args); },
    };
    const unverified = {
      revision: KOREAN_SOURCE_COMMIT,
      sha256: KOREAN_SOURCE_SHA256,
      verses: [{ book: "genesis", chapter: 1, verse: 1, text: "invented" }],
    } as unknown as VerifiedKoreanCorpus;
    const wrongRevision = {
      ...unverified,
      revision: "another-source-revision",
    } as unknown as VerifiedKoreanCorpus;

    expect((await rejectionOf(importKoreanChapters(unverified, repository))).message)
      .to.contain("not verified");
    expect((await rejectionOf(importKoreanChapters(wrongRevision, repository))).message)
      .to.contain("pinned KRV revision");
    expect(writes).to.deep.equal([]);
  });

  it("registers Korean once without changing the eight existing catalogue entries", () => {
    const catalogue = [
      'import deTkw from "./de-tkw";',
      'import srLatnSrp1865 from "./sr-Latn-srp1865";',
      "export const translations = [enAsv, arbKehm, nyTccl, csBkr, eeOal, deTkw, srLatnSrp1865, esBes];",
    ].join("\n");
    const registered = registerKoreanCatalogue(catalogue);
    expect(registered).to.include('import korKorean from "./kor-korean";');
    expect(registered).to.include("deTkw, korKorean, srLatnSrp1865");
    expect(registerKoreanCatalogue(registered)).to.equal(registered);
    expect(() => registerKoreanCatalogue(registered.replace("deTkw, korKorean, srLatnSrp1865", "deTkw, srLatnSrp1865")))
      .to.throw("incomplete");
  });

  it("rejects a test database that matches the primary database identity", () => {
    const sameDatabase = "postgresql://user:password@localhost:5433/bible_and_pray_test?schema=public";
    expect(() => koreanImportTestDatabaseUrl({
      testDatabaseUrl: sameDatabase,
      developmentDatabaseUrl: sameDatabase,
    })).to.throw("different database");
  });

  it("compares loopback aliases as the same database in the legacy seed path", () => {
    expect(() => koreanImportTestDatabaseUrl({
      testDatabaseUrl: "postgresql://user:password@localhost:5432/bible_and_pray_test?schema=public",
      developmentDatabaseUrl: "postgresql://user:password@127.0.0.1:5432/bible_and_pray_test?schema=public",
    })).to.throw("different database");
  });

  it("rejects target overrides and noncanonical numeric IPv4 hosts in either legacy seed URL", () => {
    const safeTestUrl = "postgresql://user:password@localhost:55433/bible_and_pray_test?schema=public";
    const safeDevelopmentUrl = "postgresql://user:password@localhost:5432/bible_and_pray?schema=public";
    for (const parameter of [
      "host", "HOST", "hOsT", "%48oSt", "hostaddr", "port", "dbname", "database", "service",
      "target_session_attrs", "options",
    ]) {
      expect(() => koreanImportTestDatabaseUrl({
        testDatabaseUrl: `${safeTestUrl}&${parameter}=/var/run/postgresql`,
        developmentDatabaseUrl: safeDevelopmentUrl,
      }), parameter).to.throw();
      expect(() => koreanImportTestDatabaseUrl({
        testDatabaseUrl: safeTestUrl,
        developmentDatabaseUrl: `${safeDevelopmentUrl}&${parameter}=/var/run/postgresql`,
      }), `DATABASE_URL ${parameter}`).to.throw();
    }

    for (const host of ["127.1", "0x7f000001", "2130706433", "127.1."]) {
      expect(() => koreanImportTestDatabaseUrl({
        testDatabaseUrl: `postgresql://user:password@${host}:55433/bible_and_pray_test`,
        developmentDatabaseUrl: safeDevelopmentUrl,
      }), `TEST_DATABASE_URL host ${host}`).to.throw("canonical dotted-decimal IPv4");
      expect(() => koreanImportTestDatabaseUrl({
        testDatabaseUrl: safeTestUrl,
        developmentDatabaseUrl: `postgresql://user:password@${host}:5432/bible_and_pray`,
      }), `DATABASE_URL host ${host}`).to.throw("canonical dotted-decimal IPv4");
    }
  });

  it("rejects protected database names even when they also contain the test marker", () => {
    const protectedDatabase = "postgresql://user:password@localhost:5433/bible_and_pray_production_test?schema=public";
    expect(() => koreanImportTestDatabaseUrl({ testDatabaseUrl: protectedDatabase }))
      .to.throw("disposable database");
  });

  it("requires an explicitly separate local disposable database for optional seeding", () => {
    const safe = "postgresql://user:password@localhost:5433/bible_and_pray_test?schema=public";
    expect(koreanImportTestDatabaseUrl({
      testDatabaseUrl: safe,
      developmentDatabaseUrl: "postgresql://user:password@localhost:5432/bible_and_pray?schema=public",
    })).to.equal(safe);
    expect(() => koreanImportTestDatabaseUrl({ testDatabaseUrl: "postgresql://u:p@remote.example/bible_and_pray_test" }))
      .to.throw("local PostgreSQL");
    expect(() => koreanImportTestDatabaseUrl({ testDatabaseUrl: "postgresql://u:p@localhost/bible_and_pray" }))
      .to.throw("disposable database");
    expect(() => koreanImportTestDatabaseUrl({ testDatabaseUrl: safe, nodeEnv: "production" }))
      .to.throw("disabled");
  });

  realSourceTest("imports all pinned Korean rows in original reference order with exact text", async function () {
    this.timeout(30000);
    const bytes = fs.readFileSync(pinnedSourcePath!);
    const corpus = parseVerifiedKoreanSource(bytes);
    const independentlyParsedRows = parseOsis(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const originalRows = corpus.verses.map(({ book, chapter, verse, text }) => ({ book, chapter, verse, text }));
    const originalText = corpus.verses.map(row => row.text);
    const stored = new Map<string, { verse: number; text: string }[]>();
    const revisions: string[] = [];
    const writer = {
      save: async (ref: { version: string; book: string; chapter: number }, verses: { verse: number; text: string }[], revision?: string) => {
        expect(ref.version).to.equal("kor-korean");
        revisions.push(revision ?? "");
        stored.set(`${ref.book}/${ref.chapter}`, verses);
      },
    };

    expect(corpus.revision).to.equal("68b2745a4373");
    expect(corpus.sha256).to.equal("fa55e0dcd7ee1dd3cced563b1e3108c01c6bd774f095a3e773996c4b0a2e7f24");
    expect(corpus.verses).to.have.length(31085);
    expect(corpus.report).to.include({ books: 66, chapters: 1189, verses: 31085 });
    expect(corpus.report.gaps).to.have.length(18);
    expect(corpus.report.extras).to.deep.equal(["3 John 1:15"]);
    expect(corpus.verses).to.deep.equal(independentlyParsedRows);
    expect(corpus.verses.map(row => row.text)).to.deep.equal(originalText);

    const result = await importKoreanChapters(corpus, writer);
    expect(result).to.deep.equal({ chapters: 1189, verses: 31085 });
    expect(stored.size).to.equal(1189);
    expect(revisions).to.deep.equal(Array(1189).fill("68b2745a4373"));

    const reconstructedRows = koreanChapters([...corpus.verses]).flatMap(chapter => {
      const verses = stored.get(`${chapter.book}/${chapter.chapter}`);
      expect(verses).to.deep.equal(chapter.verses);
      return verses!.map(row => ({ book: chapter.book, chapter: chapter.chapter, verse: row.verse, text: row.text }));
    });
    expect(reconstructedRows).to.deep.equal(originalRows);
    expect(new Set(reconstructedRows.map(row => `${row.book}.${row.chapter}.${row.verse}`)).size).to.equal(31085);
    expect(reconstructedRows.some(row => row.book === "luke" && row.chapter === 23 && row.verse === 17)).to.equal(false);
    expect(reconstructedRows.find(row => row.book === "3john" && row.chapter === 1 && row.verse === 15)?.text)
      .to.equal(originalRows.find(row => row.book === "3john" && row.chapter === 1 && row.verse === 15)?.text);

    const crosswalk = createKoreanCanonicalCrosswalkIndex(corpus.verses);
    expect(crosswalk.sourceVerseCount).to.equal(31085);
    expect(crosswalk.mappedCanonicalReferenceCount).to.equal(31091);
    expect(crosswalk.sourceRows.every((row, position) => row.source === corpus.verses[position])).to.equal(true);
    expect(crosswalk.sourceToCanonical({ book: "3john", chapter: 1, verse: 15 }))
      .to.deep.equal([{ book: "3john", chapter: 1, verse: 14 }]);

    const metadata = koreanTranslationMeta(corpus);
    expect(metadata).to.include({ id: "kor-korean", revision: "68b2745a4373", name: "Korean Revised Version" });
    expect(metadata.attribution).to.equal(korKorean.attribution);
    expect(metadata.attribution).to.include(KRV_ATTRIBUTION);
    expect(publicTranslation({ ...metadata, books: [] })).not.to.have.property("revision");
    const generated = renderKoreanTranslation(corpus);
    expect(generated).to.include(`from ${KOREAN_SOURCE_URL} at 68b2745a4373`);
    expect(generated).to.include(KOREAN_SOURCE_SHA256);
    expect(generated).to.include(`attribution: ${JSON.stringify(korKorean.attribution)}`);
    expect(generated).to.equal(fs.readFileSync("src/models/translations/kor-korean.ts", "utf8"));
    expect(translations.map(translation => translation.id)).to.deep.equal([
      "en-asv", "en-draft", "arb-kehm", "ny-tccl", "cs-bkr", "ee-oal", "de-tkw", "kor-korean", "ko-draft", "sr-Latn-srp1865", "es-bes", "tl-draft",
    ]);
    expect(canonicalBooks).to.have.length(66);
  });
});
