/**
 * Mocha root setup, required before the spec files load (see the `test` script in package.json).
 *
 * test/auth.integration.spec.ts drives the real Express app, and the app connects through
 * src/utils/prisma using the DATABASE_URL that src/config reads at import time. Left alone that
 * is the development database, which is why `yarn test` could write to it. When a disposable test
 * database is configured this points DATABASE_URL at it first: dotenv does not overwrite a
 * variable that is already set, so src/config picks this value up instead of the one in .env.
 *
 * With no test database configured nothing is touched — the database-backed suites skip and no
 * connection is opened. With an unsafe one the whole run stops here, rather than quietly using
 * DATABASE_URL.
 *
 * Load order: `.env` first, so a DATABASE_URL or TEST_DATABASE_URL configured there is visible
 * to the guard; then the guard, which captures the development target and decides; then the
 * redirect below. dotenv leaves a variable the shell or CI already set alone, so neither `.env`
 * entry can override an explicit one. The guard loads `.env` itself as well, so the order cannot
 * be broken by reordering these imports; this one is here because the environment must be
 * complete before anything in this file reads it.
 *
 * Both imports must come before anything that reads DATABASE_URL, so the guard records the
 * development target before it is replaced.
 */
import "dotenv/config";
import { testDatabaseDecision, UnsafeTestDatabaseError } from "./helpers/test-database";

if (testDatabaseDecision.mode === "refuse") {
  throw new UnsafeTestDatabaseError(`Refusing to run the test suite. ${testDatabaseDecision.reason}`);
}

if (testDatabaseDecision.mode === "run") {
  process.env.DATABASE_URL = testDatabaseDecision.target.url;
}
