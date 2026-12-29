/**
 * Seeds the text of our own translations into `bible_chapters`:
 *
 *   yarn translation:seed            # check every seed file, then write the rows
 *   yarn translation:seed --check    # check only; writes nothing
 *
 * Files live in prisma/seed/bible/<book id>/<chapter>.<translation id>.json, one per chapter per
 * translation (see src/scripts/admission/bible-seed.ts). Each translation needs a file in
 * src/models/translations/ with source: "seeded" and the revision its files give; the check
 * prints the right value when they differ.
 *
 * Safe to run again: rows are keyed by revision, version, book and chapter, and existing rows are
 * skipped. Changed text gets a new revision, so it is written as new rows and the old ones stay
 * until removed. It only ever adds rows for seeded translations; it never changes or deletes
 * anything else. Runs against DATABASE_URL.
 *
 * The dev deploy (.github/workflows/deploy-dev.yml) runs the built copy after the migrations and
 * before the new container starts: `node dist/scripts/seed-bible.js`. If it fails, the deploy
 * stops there and the running API is left as it was.
 */
import path from "path";
import { allTranslations } from "../models/bible.model";
import { createChapterRepository } from "../repositories/bible.repository";
import { connectToDatabase, disconnectFromDatabase, getPrisma } from "../utils/prisma";
import { planSeed, readSeedRoots, SeedError, SeedPlan } from "./admission/bible-seed";

const SEED_ROOT = path.resolve(__dirname, "../../prisma/seed/bible");
const OAT_SEED_ROOT = path.resolve(__dirname, "../../prisma/seed/oat");

/** Host and database name only, for the log: never the credentials. */
function describeDatabase(url: string | undefined) {
  if (!url) return "(DATABASE_URL is not set)";
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}${parsed.pathname}`;
  } catch {
    return "(DATABASE_URL is not a valid URL)";
  }
}

async function main() {
  const checkOnly = process.argv.slice(2).includes("--check");
  let plans: SeedPlan[];
  try {
    plans = planSeed(readSeedRoots({ bibleRoot: SEED_ROOT, oatRoot: OAT_SEED_ROOT }), allTranslations);
  } catch (error) {
    if (!(error instanceof SeedError)) throw error;
    console.error(`Seed files failed the check:\n${error.message}`);
    process.exitCode = 1;
    return;
  }
  for (const plan of plans) {
    const verses = plan.chapters.reduce((sum, chapter) => sum + chapter.verses.length, 0);
    console.log(`${plan.id} @ ${plan.revision}: ${plan.chapters.length} chapters, ${verses} verses.`);
  }
  if (checkOnly) {
    console.log("Check only: nothing was written.");
    return;
  }

  console.log(`Writing to ${describeDatabase(process.env.DATABASE_URL)}`);
  await connectToDatabase();
  try {
    const repository = createChapterRepository(getPrisma().bibleChapter);
    for (const plan of plans) {
      for (const { book, chapter, verses } of plan.chapters) {
        await repository.save({ version: plan.id, book, chapter }, verses, plan.revision);
      }
      console.log(`${plan.id}: done.`);
    }
  } finally {
    await disconnectFromDatabase();
  }
}

main().catch(error => {
  // A plain message and a nonzero exit, so a deploy that runs this stops before the new API starts.
  console.error(`Seeding the Bible translations failed: ${(error as Error)?.message ?? error}`);
  process.exitCode = 1;
});
