/**
 * Decides whether the database-backed suites may run, and refuses to let their destructive
 * cleanup touch anything but a database that is explicitly disposable.
 *
 * Those suites empty tables (`TRUNCATE … CASCADE`) before every test, so a misconfigured
 * `TEST_DATABASE_URL` destroys real data. Nothing here trusts a variable's *name*: the URL is
 * parsed and its scheme, host, port and database name are inspected. Checks never run against
 * substrings of the raw string, so `postgresql://u:p@prod.example.com/app?options=test` is
 * refused rather than mistaken for a test database.
 *
 * Load order matters, so this module controls it. It reads DATABASE_URL and TEST_DATABASE_URL
 * once, at import time, and loads `.env` itself first: either may be configured there rather than
 * exported in the shell, and without `.env` the development target would fall back to the default
 * below — a database nobody develops against — leaving the "same database" check comparing against
 * nothing real. dotenv never overwrites a variable that is already set, so a value from the shell
 * or from CI still wins over `.env`.
 *
 * Loading `.env` here, and not only in `test/setup.ts`, keeps the module self-sufficient: the same
 * rules apply when mocha is pointed straight at a spec and `test/setup.ts` never runs.
 *
 * It still does not import `src/config`, which captures DATABASE_URL into a constant and would
 * freeze the development value before `test/setup.ts` has a chance to redirect it.
 */
import "dotenv/config";

/** One end of a comparison: a connection URL reduced to the parts that identify a database. */
export type DatabaseTarget = {
  /** The URL as given, for handing to Prisma. */
  url: string;
  /** Lowercased, with the local aliases (127.0.0.1, ::1, 0.0.0.0) normalised to "localhost". */
  host: string;
  port: number;
  database: string;
};

/**
 * Mirrors the fallback in src/config.ts. An unset DATABASE_URL still resolves to a real database
 * at runtime, so it must still take part in the "same database" check.
 */
export const DEFAULT_DEVELOPMENT_URL = "postgresql://postgres:postgres@localhost:5432/bible_and_pray?schema=public";

const POSTGRES_DEFAULT_PORT = 5432;

const LOCAL_ALIASES = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"]);

/** A database counts as disposable only when its name carries "test" as a whole word. */
const DISPOSABLE_NAME = /(?:^|[_-])test(?:[_-]|$)/i;

/**
 * Names that must never be emptied, even when they also say "test".
 *
 * Matched as whole words, separated by start/end or _ -, exactly like DISPOSABLE_NAME above.
 * A plain substring match refused ordinary names for the letters inside them: "domain_test"
 * for "main", "delivery_test" and "olive_test" for "live", "prerelease_test" for "release".
 */
const PROTECTED_NAME = /(?:^|[_-])(prod|production|live|staging|release|backup|main)(?:[_-]|$)/i;

/** A test database that is missing, unreadable or unsafe to empty. */
export class UnsafeTestDatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeTestDatabaseError";
  }
}

/** Reduces a PostgreSQL connection string to the parts that identify a database. */
export function parseDatabaseUrl(raw: string, label = "database URL"): DatabaseTarget {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeTestDatabaseError(`${label} is not a valid URL.`);
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new UnsafeTestDatabaseError(`${label} must be a postgresql:// connection string, not "${url.protocol}//".`);
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, "")).trim();
  if (!database) throw new UnsafeTestDatabaseError(`${label} does not name a database.`);

  const hostname = url.hostname.toLowerCase();
  if (!hostname) throw new UnsafeTestDatabaseError(`${label} does not name a host.`);

  const port = url.port ? Number(url.port) : POSTGRES_DEFAULT_PORT;
  if (!Number.isInteger(port) || port <= 0) throw new UnsafeTestDatabaseError(`${label} has an invalid port.`);

  return { url: raw, host: LOCAL_ALIASES.has(hostname) ? "localhost" : hostname, port, database };
}

/** Whether two targets are the same physical database, whatever schema each URL asks for. */
export const sameDatabase = (a: DatabaseTarget, b: DatabaseTarget) =>
  a.host === b.host && a.port === b.port && a.database === b.database;

/**
 * `skip`: no test database configured, so the suites are pending (the long-standing behaviour).
 * `run`: the target is safe to empty. `refuse`: a test database is configured but using it would
 * be unsafe — the suites must fail loudly rather than quietly fall back to DATABASE_URL.
 */
export type TestDatabaseDecision =
  | { mode: "skip"; reason: string }
  | { mode: "run"; target: DatabaseTarget }
  | { mode: "refuse"; reason: string };

/** The whole rule set, as a pure function of the environment so it can be tested directly. */
export function decideTestDatabase(env: {
  testDatabaseUrl?: string;
  developmentDatabaseUrl?: string;
  nodeEnv?: string;
}): TestDatabaseDecision {
  const configured = env.testDatabaseUrl?.trim();
  if (!configured) {
    return { mode: "skip", reason: "TEST_DATABASE_URL is not set, so the database-backed suites are skipped." };
  }

  if ((env.nodeEnv ?? "").trim().toLowerCase() === "production") {
    return {
      mode: "refuse",
      reason: 'NODE_ENV is "production". These suites empty tables and must never run against a production environment.',
    };
  }

  let target: DatabaseTarget;
  try {
    target = parseDatabaseUrl(configured, "TEST_DATABASE_URL");
  } catch (error) {
    return { mode: "refuse", reason: (error as Error).message };
  }

  if (PROTECTED_NAME.test(target.database)) {
    return {
      mode: "refuse",
      reason: `TEST_DATABASE_URL names the database "${target.database}", which reads as a real environment. Refusing to empty it.`,
    };
  }

  if (!DISPOSABLE_NAME.test(target.database)) {
    return {
      mode: "refuse",
      reason:
        `TEST_DATABASE_URL names the database "${target.database}", which is not marked as disposable. ` +
        'Use a database whose name carries "test" as a word, such as "bible_and_pray_test".',
    };
  }

  // Without a readable development URL there is no way to prove the two differ, so refuse.
  let development: DatabaseTarget;
  try {
    development = parseDatabaseUrl(env.developmentDatabaseUrl?.trim() || DEFAULT_DEVELOPMENT_URL, "DATABASE_URL");
  } catch (error) {
    return {
      mode: "refuse",
      reason: `${(error as Error).message} Without it the test database cannot be shown to be a different database.`,
    };
  }

  if (sameDatabase(target, development)) {
    return {
      mode: "refuse",
      reason:
        `TEST_DATABASE_URL and DATABASE_URL both point at "${development.database}" on ` +
        `${development.host}:${development.port}. These suites empty tables, so the test database must be separate.`,
    };
  }

  return { mode: "run", target };
}

/** The development target from the shell or `.env`, as it stood before any redirect. */
export const developmentDatabaseUrl = process.env.DATABASE_URL;

/** The decision for this process, made once, before anything opens a connection. */
export const testDatabaseDecision: TestDatabaseDecision = decideTestDatabase({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  developmentDatabaseUrl,
  nodeEnv: process.env.NODE_ENV,
});

/** The validated URL, or undefined when the suites are skipped or refused. */
export const testDatabaseUrl = testDatabaseDecision.mode === "run" ? testDatabaseDecision.target.url : undefined;

/** The target to empty. Throws unless it is safe — call before connecting or truncating. */
export function assertDisposableTestDatabase(): DatabaseTarget {
  if (testDatabaseDecision.mode === "run") return testDatabaseDecision.target;
  throw new UnsafeTestDatabaseError(testDatabaseDecision.reason);
}
