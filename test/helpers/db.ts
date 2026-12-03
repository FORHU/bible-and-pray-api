import { PrismaClient } from "@prisma/client";
import fs from "fs";
import os from "os";
import path from "path";
import { LocalAudioStorage } from "../../src/services/audio-storage.service";

/**
 * Integration tests run against a real PostgreSQL database, because the rules they cover (one
 * voice per verse, one per user per book, one report per user) are enforced by its constraints.
 * Point TEST_DATABASE_URL at a disposable database with the migrations applied; without it these
 * suites are skipped. Every test starts from empty tables.
 */
export const testDatabaseUrl = process.env.TEST_DATABASE_URL;

export function describeDb(title: string, body: (ctx: { db: () => PrismaClient }) => void) {
  const suite = testDatabaseUrl ? describe : describe.skip;
  suite(title, function () {
    this.timeout(20000);
    let client: PrismaClient;
    before(async () => {
      client = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
      await client.$connect();
    });
    beforeEach(async () => {
      await client.$executeRawUnsafe(
        `TRUNCATE "chapter_reads", "payment_events", "book_entitlements", "book_purchases", "moderation_actions",
         "voice_over_reports", "voice_overs", "user_roles", "refresh_tokens", "users" CASCADE`,
      );
    });
    after(async () => {
      await client?.$disconnect();
    });
    body({ db: () => client });
  });
}

let users = 0;

export async function createUser(db: PrismaClient, displayName: string | null = `Reader ${++users}`) {
  return db.user.create({
    data: { email: `reader${++users}-${Date.now()}@example.com`, passwordHash: "x", displayName },
  });
}

/** Audio storage in a fresh temporary folder. */
export function tempStorage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "voice-overs-"));
  return { dir, storage: new LocalAudioStorage(dir), files: () => fs.readdirSync(dir) };
}
