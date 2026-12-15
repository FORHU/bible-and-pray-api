const DEFAULT_DEVELOPMENT_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/bible_and_pray?schema=public";
const DISPOSABLE_DATABASE_NAME = /(?:^|[_-])test(?:[_-]|$)/i;
const PROTECTED_DATABASE_NAME = /(?:^|[_-])(prod|production|live|staging|release|backup|main)(?:[_-]|$)/i;

type DatabaseIdentity = { host: string; port: number; database: string };

function identity(raw: string): DatabaseIdentity {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Import database URL is invalid.");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("Import database must use PostgreSQL.");
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, "")).trim();
  if (!database || !url.hostname) throw new Error("Import database URL must name a database and host.");
  return { host: url.hostname.toLowerCase(), port: Number(url.port || 5432), database };
}

/** Requires an explicitly configured, separate local disposable database for importer seeding. */
export function koreanImportTestDatabaseUrl(env: {
  testDatabaseUrl?: string;
  developmentDatabaseUrl?: string;
  nodeEnv?: string;
}): string {
  if ((env.nodeEnv ?? "").trim().toLowerCase() === "production") {
    throw new Error("Korean test imports are disabled when NODE_ENV is production.");
  }
  const raw = env.testDatabaseUrl?.trim();
  if (!raw) throw new Error("Set TEST_DATABASE_URL to a separate local disposable database before using --seed-test.");
  const target = identity(raw);
  if (!new Set(["localhost", "127.0.0.1", "::1", "[::1]"]).has(target.host)) {
    throw new Error("Korean test imports require a local PostgreSQL database.");
  }
  if (PROTECTED_DATABASE_NAME.test(target.database) || !DISPOSABLE_DATABASE_NAME.test(target.database)) {
    throw new Error("TEST_DATABASE_URL must name a disposable database with 'test' as a whole word.");
  }
  const development = identity(env.developmentDatabaseUrl?.trim() || DEFAULT_DEVELOPMENT_DATABASE_URL);
  if (target.host === development.host && target.port === development.port && target.database === development.database) {
    throw new Error("TEST_DATABASE_URL must point to a different database than DATABASE_URL.");
  }
  return raw;
}
