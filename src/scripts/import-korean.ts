import "dotenv/config";
import fs from "fs";
import path from "path";
import { PrismaClient } from "@prisma/client";
import { canonicalBooks } from "../models/canon";
import { createChapterRepository } from "../repositories/bible.repository";
import { koreanImportTestDatabaseUrl } from "./admission/korean-import-target";
import {
  importKoreanChapters,
  parseVerifiedKoreanSource,
  registerKoreanCatalogue,
  renderKoreanTranslation,
} from "./admission/korean-import";

async function main() {
  const args = process.argv.slice(2);
  const sourcePath = args.find(arg => !arg.startsWith("--"));
  const seedTest = args.includes("--seed-test");
  if (!sourcePath || args.some(arg => arg.startsWith("--") && arg !== "--seed-test") || args.filter(arg => !arg.startsWith("--")).length !== 1) {
    console.error("Usage: yarn translation:korean -- <local-kor-korean.osis.xml> [--seed-test]");
    process.exitCode = 1;
    return;
  }

  let source: Buffer;
  try {
    source = fs.readFileSync(path.resolve(sourcePath));
  } catch {
    console.error("Could not read the local OSIS file.");
    process.exitCode = 1;
    return;
  }

  let verifiedSource;
  try {
    verifiedSource = parseVerifiedKoreanSource(source);
  } catch (error) {
    console.error(`Korean source verification or admission failed: ${(error as Error).message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Verified source: ${source.byteLength} bytes, SHA-256 ${verifiedSource.sha256}, commit ${verifiedSource.revision}.`);
  const report = verifiedSource.report;
  console.log(`Korean source: ${report.books} books, ${report.chapters} chapters, ${report.verses} verses.`);
  console.log(`Known source gaps (${report.gaps.length}): ${report.gaps.join("; ")}`);

  const sourceRevision = verifiedSource.revision;
  const translationPath = path.resolve(__dirname, "../models/translations/kor-korean.ts");
  const cataloguePath = path.resolve(__dirname, "../models/translations/index.ts");
  const translationSource = renderKoreanTranslation(verifiedSource);
  const existingTranslation = fs.existsSync(translationPath) ? fs.readFileSync(translationPath, "utf8") : undefined;
  if (existingTranslation !== undefined && existingTranslation !== translationSource) {
    throw new Error("Existing Korean translation module differs from this validated source; refusing to overwrite it.");
  }
  const catalogueSource = fs.readFileSync(cataloguePath, "utf8");
  const updatedCatalogue = registerKoreanCatalogue(catalogueSource);

  if (seedTest) {
    const databaseUrl = koreanImportTestDatabaseUrl({
      testDatabaseUrl: process.env.TEST_DATABASE_URL,
      developmentDatabaseUrl: process.env.DATABASE_URL,
      nodeEnv: process.env.NODE_ENV,
    });
    const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    try {
      await prisma.$connect();
      const seeded = await importKoreanChapters(verifiedSource, createChapterRepository(prisma.bibleChapter));
      console.log(`Saved ${seeded.verses} Korean verses in ${seeded.chapters} chapters to the disposable test database.`);
    } finally {
      await prisma.$disconnect();
    }
  }

  if (existingTranslation === undefined) fs.writeFileSync(translationPath, translationSource, { encoding: "utf8", flag: "wx" });
  if (updatedCatalogue !== catalogueSource) fs.writeFileSync(cataloguePath, updatedCatalogue, "utf8");
  console.log(`Korean admission complete. Revision: ${sourceRevision}`);
  if (!seedTest) console.log("No database records were written. Use --seed-test only with a separate local disposable TEST_DATABASE_URL.");
  console.log(`Canonical books expected: ${canonicalBooks.length}. KRV attribution and the Korean Bible Society's text-use position are recorded; territorial distribution and future audio rights remain separate review items.`);
}

main().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
