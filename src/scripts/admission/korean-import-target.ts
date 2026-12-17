import { isIP } from "net";

const DEFAULT_DEVELOPMENT_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/bible_and_pray?schema=public";
const DISPOSABLE_DATABASE_NAME = /(?:^|[_-])test(?:[_-]|$)/i;
const PROTECTED_DATABASE_NAME = /(?:^|[_-])(prod|production|live|staging|release|backup|main)(?:[_-]|$)/i;

const PRISMA_SAFE_CONNECTION_PARAMETERS = new Set([
  "schema",
  "connection_limit",
  "connect_timeout",
  "pool_timeout",
  "sslmode",
  "sslcert",
  "sslrootcert",
  "sslidentity",
  "sslpassword",
  "sslaccept",
  "socket_timeout",
  "pgbouncer",
  "statement_cache_size",
  "application_name",
  "channel_binding",
]);
const TARGET_AFFECTING_CONNECTION_PARAMETERS = new Set([
  "host",
  "hostaddr",
  "port",
  "dbname",
  "database",
  "service",
  "target_session_attrs",
  "options",
]);
const NUMERIC_IPV4_HOST = /^(?:0x[0-9a-f]+|[0-9]+)(?:\.(?:0x[0-9a-f]+|[0-9]+)){0,3}$/i;

export type KoreanDatabaseIdentity = { host: string; port: number; database: string };

/** Strictly reduces a PostgreSQL URL to its effective, unambiguous database identity. */
export function parseKoreanDatabaseIdentity(
  raw: string,
  label: "DATABASE_URL" | "TEST_DATABASE_URL",
): KoreanDatabaseIdentity {
  if (raw.includes("#")) throw new Error(`${label} must not contain a URL fragment.`);

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} must be a valid PostgreSQL URL.`);
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error(`${label} must use PostgreSQL.`);
  }

  const seenParameters = new Set<string>();
  for (const [rawName] of url.searchParams) {
    const name = rawName.toLowerCase();
    if (seenParameters.has(name)) {
      throw new Error(`${label} has duplicate or ambiguous PostgreSQL URL options.`);
    }
    seenParameters.add(name);
    if (TARGET_AFFECTING_CONNECTION_PARAMETERS.has(name)) {
      throw new Error(`${label} has ambiguous PostgreSQL target options.`);
    }
    if (rawName !== name || !PRISMA_SAFE_CONNECTION_PARAMETERS.has(name)) {
      throw new Error(`${label} has unsupported PostgreSQL URL options.`);
    }
  }

  let database: string;
  try {
    database = decodeURIComponent(url.pathname.replace(/^\//, "")).trim();
  } catch {
    throw new Error(`${label} has an invalid database name.`);
  }
  const host = url.hostname.toLowerCase();
  if (!database || !host) throw new Error(`${label} must identify a host and database.`);
  if (host.includes(",") || host.includes("%") || url.host.includes(",")) {
    throw new Error(`${label} must identify exactly one PostgreSQL host.`);
  }
  if (host.endsWith("..")) throw new Error(`${label} has an ambiguous trailing-dot hostname.`);
  const normalizedHost = host.replace(/\.$/, "");
  if (NUMERIC_IPV4_HOST.test(normalizedHost)) {
    let canonicalHost: string;
    try {
      // WHATWG URL parsing canonicalizes legacy numeric IPv4 forms without parsing DNS names.
      canonicalHost = new URL(`http://${normalizedHost}`).hostname.toLowerCase();
    } catch {
      throw new Error(`${label} has an invalid numeric IPv4 host.`);
    }
    if (isIP(canonicalHost) !== 4 || canonicalHost !== normalizedHost) {
      throw new Error(`${label} must use canonical dotted-decimal IPv4.`);
    }
  }
  if (normalizedHost === "0.0.0.0") {
    throw new Error(`${label} must not use the unspecified IPv4 address.`);
  }

  const port = Number(url.port || 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${label} has an invalid port.`);
  }

  return {
    host: new Set(["localhost", "127.0.0.1", "::1", "[::1]"]).has(normalizedHost) ? "localhost" : normalizedHost,
    port,
    database,
  };
}

export function sameKoreanDatabase(left: KoreanDatabaseIdentity, right: KoreanDatabaseIdentity): boolean {
  return left.host === right.host && left.port === right.port && left.database === right.database;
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
  const target = parseKoreanDatabaseIdentity(raw, "TEST_DATABASE_URL");
  if (target.host !== "localhost") {
    throw new Error("Korean test imports require a local PostgreSQL database.");
  }
  if (PROTECTED_DATABASE_NAME.test(target.database) || !DISPOSABLE_DATABASE_NAME.test(target.database)) {
    throw new Error("TEST_DATABASE_URL must name a disposable database with 'test' as a whole word.");
  }
  const developmentUrl = env.developmentDatabaseUrl?.trim() || DEFAULT_DEVELOPMENT_DATABASE_URL;
  const development = parseKoreanDatabaseIdentity(developmentUrl, "DATABASE_URL");
  if (sameKoreanDatabase(target, development)) {
    throw new Error("TEST_DATABASE_URL and DATABASE_URL identify the same database; a different database is required.");
  }
  return raw;
}
