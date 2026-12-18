import { PrismaClient } from "@prisma/client";
import fs from "fs";
import os from "os";
import path from "path";
import { LocalFileStorage } from "../../src/services/audio-storage.service";
import { assertDisposableTestDatabase, testDatabaseDecision, UnsafeTestDatabaseError } from "./test-database";

/**
 * Integration tests run against a real PostgreSQL database, because the rules they cover (one
 * voice per verse, one per user per book, one report per user) are enforced by its constraints.
 * Point TEST_DATABASE_URL at a disposable database with the migrations applied; without it these
 * suites are skipped. Every test starts from empty tables.
 *
 * The target is never taken on trust: see test/helpers/test-database.ts for the rules that decide
 * whether a configured database may be emptied. A configured but unsafe target fails the suite
 * instead of falling back to DATABASE_URL.
 */
export { testDatabaseUrl } from "./test-database";

/** Emptied before every test, children before parents. */
const TRUNCATE = `TRUNCATE "notification_outbox", "notification_settings", "device_tokens", "chapter_reads", "payment_events", "book_entitlements", "book_purchases", "moderation_actions",
         "voice_manifest_fetches", "voice_over_reports", "voice_overs", "prayer_rounds", "prayer_requests", "user_roles", "refresh_tokens", "users" CASCADE`;

export function describeDb(title: string, body: (ctx: { db: () => PrismaClient }) => void) {
  const decision = testDatabaseDecision;

  // Configured but unsafe: register the suite so the refusal is reported against it, and fail in
  // `before` — no client is built, so nothing connects and nothing is truncated.
  if (decision.mode === "refuse") {
    describe(title, function () {
      before(() => {
        throw new UnsafeTestDatabaseError(decision.reason);
      });
      body({
        db: () => {
          throw new UnsafeTestDatabaseError(decision.reason);
        },
      });
    });
    return;
  }

  const suite = decision.mode === "run" ? describe : describe.skip;
  suite(title, function () {
    this.timeout(20000);
    let client: PrismaClient;
    before(async () => {
      // Belt and braces: proves the target is disposable before the first query, even when this
      // suite is reached without test/setup.ts having run (e.g. mocha invoked directly).
      const target = assertDisposableTestDatabase();
      client = new PrismaClient({ datasources: { db: { url: target.url } } });
      await client.$connect();
    });
    beforeEach(async () => {
      await client.$executeRawUnsafe(TRUNCATE);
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
  return { dir, storage: new LocalFileStorage(dir), files: () => fs.readdirSync(dir) };
}
