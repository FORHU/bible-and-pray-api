import "dotenv/config";
import fs from "fs";
import path from "path";
import { PrismaClient } from "@prisma/client";
import { createKoreanProvisioningRepository } from "../repositories/korean-provisioning.repository";
import { validateKoreanCrosswalk } from "./admission/korean-canonical-crosswalk";
import {
  KOREAN_SOURCE_COMMIT,
  KOREAN_SOURCE_URL,
  KOREAN_SOURCE_SHA256,
  KOREAN_SOURCE_SIZE,
  KOREAN_TRANSLATION_ID,
  KoreanChapterProvisioner,
  KoreanProvisioningResult,
  parseVerifiedKoreanSource,
  provisionVerifiedKoreanChapters,
} from "./admission/korean-import";
import {
  koreanImportTestDatabaseUrl,
  parseKoreanDatabaseIdentity,
  sameKoreanDatabase,
} from "./admission/korean-import-target";

const PRODUCTION_CONFIRMATION = `${KOREAN_TRANSLATION_ID}@${KOREAN_SOURCE_COMMIT}`;
const TEST_DATABASE_NAME = /(?:^|[_-])test(?:[_-]|$)/i;

export type KoreanProvisionTarget = "test" | "database";
export type KoreanProvisionOptions = {
  sourcePath: string;
  target: KoreanProvisionTarget;
  apply: boolean;
};

export type KoreanProvisioningRunResult = KoreanProvisioningResult & {
  books: number;
  mappedCanonicalReferences: number;
  canonicalAbsences: number;
};

export function parseKoreanProvisionArguments(args: readonly string[]): KoreanProvisionOptions {
  let sourcePath: string | undefined;
  let target: KoreanProvisionTarget | undefined;
  let apply = false;

  for (let index = 0; index < args.length; index++) {
    const value = args[index];
    if (value === "--target") {
      const targetValue = args[++index];
      if (targetValue !== "test" && targetValue !== "database") {
        throw new Error("--target must be either 'test' or 'database'.");
      }
      if (target) throw new Error("Specify --target only once.");
      target = targetValue;
    } else if (value === "--apply") {
      if (apply) throw new Error("Specify --apply only once.");
      apply = true;
    } else if (value.startsWith("--")) {
      throw new Error(`Unsupported Korean provisioning option: ${value}`);
    } else {
      if (sourcePath) throw new Error("Provide exactly one local pinned Korean OSIS file.");
      if (/^https?:\/\//i.test(value)) {
        throw new Error("Provide a local copy of the pinned Korean OSIS file; arbitrary URLs are not accepted.");
      }
      sourcePath = value;
    }
  }

  if (!sourcePath) throw new Error("A local pinned Korean OSIS file is required.");
  if (!target) throw new Error("Select an explicit database target with --target test or --target database.");
  if (!apply) throw new Error("Database provisioning requires the explicit --apply flag.");
  return { sourcePath, target, apply };
}

export function koreanProvisioningDatabaseUrl(
  target: KoreanProvisionTarget,
  env: { testDatabaseUrl?: string; databaseUrl?: string; nodeEnv?: string; confirmation?: string },
): string {
  if (target === "test") {
    return koreanImportTestDatabaseUrl({
      testDatabaseUrl: env.testDatabaseUrl,
      developmentDatabaseUrl: env.databaseUrl,
      nodeEnv: env.nodeEnv,
    });
  }

  if ((env.nodeEnv ?? "").trim().toLowerCase() !== "production") {
    throw new Error("The database target is allowed only with NODE_ENV=production.");
  }
  if (env.confirmation !== PRODUCTION_CONFIRMATION) {
    throw new Error(`Set KOREAN_PROVISION_CONFIRMATION=${PRODUCTION_CONFIRMATION} to authorize this pinned KRV import.`);
  }
  const databaseUrl = env.databaseUrl?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL must be provided through the deployment secret environment.");

  const database = parseKoreanDatabaseIdentity(databaseUrl, "DATABASE_URL");
  if (TEST_DATABASE_NAME.test(database.database)) {
    throw new Error("DATABASE_URL identifies a test database; refusing the production target.");
  }

  if (env.testDatabaseUrl !== undefined) {
    const testDatabaseUrl = env.testDatabaseUrl.trim();
    if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is configured but empty; refusing an ambiguous target.");
    const testDatabase = parseKoreanDatabaseIdentity(testDatabaseUrl, "TEST_DATABASE_URL");
    if (sameKoreanDatabase(database, testDatabase)) {
      throw new Error("DATABASE_URL and TEST_DATABASE_URL identify the same database.");
    }
  }

  return databaseUrl;
}

/** Verifies the entire pinned source and crosswalk before the repository factory can connect. */
export async function provisionKoreanSourceBytes(
  source: Buffer,
  repositoryFactory: () => Promise<KoreanChapterProvisioner>,
): Promise<KoreanProvisioningRunResult> {
  const corpus = parseVerifiedKoreanSource(source);
  const crosswalk = validateKoreanCrosswalk([...corpus.verses]);
  if (crosswalk.books !== 66 || crosswalk.chapters !== 1189 || crosswalk.sourceVerses !== 31085 ||
      crosswalk.mappedCanonicalReferences !== 31091 || crosswalk.canonicalAbsences.length !== 11) {
    throw new Error("Pinned KRV crosswalk totals do not match the approved corpus.");
  }

  const repository = await repositoryFactory();
  const result = await provisionVerifiedKoreanChapters(corpus, repository);
  return {
    ...result,
    books: crosswalk.books,
    mappedCanonicalReferences: crosswalk.mappedCanonicalReferences,
    canonicalAbsences: crosswalk.canonicalAbsences.length,
  };
}

async function main(): Promise<void> {
  let prisma: PrismaClient | undefined;
  try {
    const options = parseKoreanProvisionArguments(process.argv.slice(2));
    let source: Buffer;
    try {
      source = fs.readFileSync(path.resolve(options.sourcePath));
    } catch {
      throw new Error("Could not read the local Korean OSIS artifact.");
    }

    const result = await provisionKoreanSourceBytes(source, async () => {
      const databaseUrl = koreanProvisioningDatabaseUrl(options.target, {
        testDatabaseUrl: process.env.TEST_DATABASE_URL,
        databaseUrl: process.env.DATABASE_URL,
        nodeEnv: process.env.NODE_ENV,
        confirmation: process.env.KOREAN_PROVISION_CONFIRMATION,
      });
      prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
      await prisma.$connect();
      return createKoreanProvisioningRepository(prisma);
    });

    console.log(`Verified KRV source: ${KOREAN_SOURCE_URL}`);
    console.log(`Pinned revision ${KOREAN_SOURCE_COMMIT}, ${KOREAN_SOURCE_SIZE} bytes, SHA-256 ${KOREAN_SOURCE_SHA256}.`);
    console.log(`${result.status}: ${result.books} books, ${result.chapters} chapters, ${result.verses} source rows; inserted ${result.insertedChapters} chapters.`);
    console.log(`Crosswalk verified: ${result.mappedCanonicalReferences} mapped canonical references, ${result.canonicalAbsences} absences.`);
  } catch (error) {
    console.error(`Korean provisioning failed: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally {
    await prisma?.$disconnect();
  }
}

if (require.main === module) {
  void main();
}
