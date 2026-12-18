import { parseDurationToMs } from "./duration.util";
import { isDevServer, offlineVoicesTestTranslations, offlineVoicesWithoutAgreement } from "../models/translations/offline-voices-rights";
import { parseServiceAccount } from "../services/push-sender.service";
import { keylessConfigFromEnv, keylessConfigured } from "../services/firebase-keyless-signin";

/**
 * Checks the environment before anything uses it, so a misconfigured deployment refuses to start
 * instead of looking healthy and then failing at the first login.
 *
 * Every one of these used to surface late and misleadingly. Without ACCESS_TOKEN_SECRET, `jwt.sign`
 * throws on login and `jwt.verify` throws on every authenticated request, where the catch turns it
 * into "Authorization token expired" - a 401 that sends whoever debugs it after the client's token
 * handling rather than the server's configuration. Without REFRESH_TOKEN_SECRET, `createHmac`
 * throws a TypeError. A malformed expiry fails inside `jwt.sign` or `parseDurationToMs`. An unset
 * DATABASE_URL silently resolves to the development fallback in src/config.ts, which in production
 * means a local database that may not exist or, worse, may exist with the wrong contents.
 *
 * This is a pure function of its argument: it reads no globals, throws nothing, and reports every
 * problem it finds rather than stopping at the first, so one restart reveals all of them. It is
 * also why it takes the environment as a parameter - the tests pass synthetic ones.
 *
 * Nothing here puts a value in its output. Secrets are reported as present or absent only, and a
 * connection string is reduced to host, port and database name, never its credentials.
 */

/** Used when ACCESS_TOKEN_EXPIRY is not set. Kept here so config.ts and the check agree. */
export const DEFAULT_ACCESS_TOKEN_EXPIRY = "15m";

/** Used when REFRESH_TOKEN_EXPIRY is not set. */
export const DEFAULT_REFRESH_TOKEN_EXPIRY = "30d";

/** What the check found. `errors` refuse the start; `warnings` are printed and allow it. */
export type EnvironmentReport = { errors: string[]; warnings: string[] };

/** Startup refused because the environment is unusable. `problems` holds every reason. */
export class EnvironmentError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Refusing to start. ${problems.length} environment problem(s): ${problems.join("; ")}`);
    this.name = "EnvironmentError";
  }
}

const isProduction = (env: NodeJS.ProcessEnv) => (env.NODE_ENV ?? "").trim().toLowerCase() === "production";

const given = (value: string | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

/** The parts of a connection string that are safe to name in a message. */
function describeDatabaseUrl(raw: string): string | undefined {
  // One try around the whole read, because two different steps throw: `new URL` on a malformed
  // URL, and decodeURIComponent with a URIError on malformed percent-encoding such as "/%ZZ" or
  // a truncated escape. Both have to come back as "unusable" rather than as an exception. That
  // is not cosmetic: validateEnvironment runs before startApplication's own try/catch, so a
  // throw here would leave `void start()` with an unhandled rejection instead of a refusal.
  try {
    const url = new URL(raw);
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") return undefined;
    const database = decodeURIComponent(url.pathname.replace(/^\//, "")).trim();
    if (!url.hostname || !database) return undefined;
    return `${url.hostname}:${url.port || "5432"}/${database}`;
  } catch {
    return undefined;
  }
}

/** Every problem with [env], as a pure function of it. */
export function validateEnvironment(env: NodeJS.ProcessEnv): EnvironmentReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const production = isProduction(env);

  // Each says what actually breaks: the two secrets are used by different code for different
  // things, and a message that names the wrong consequence sends the reader to the wrong place.
  const required = [
    {
      name: "ACCESS_TOKEN_SECRET",
      consequence:
        "Access tokens can be neither signed nor verified, so logging in fails and every " +
        "authenticated request answers 401 \"Authorization token expired\", which reads as a client bug.",
    },
    {
      name: "REFRESH_TOKEN_SECRET",
      consequence: "Refresh tokens cannot be hashed, so both signing in and refreshing a session fail.",
    },
  ] as const;

  for (const { name, consequence } of required) {
    if (!given(env[name])) errors.push(`${name} is not set. ${consequence}`);
  }

  const expiries = [
    { name: "ACCESS_TOKEN_EXPIRY", value: env.ACCESS_TOKEN_EXPIRY, fallback: DEFAULT_ACCESS_TOKEN_EXPIRY },
    { name: "REFRESH_TOKEN_EXPIRY", value: env.REFRESH_TOKEN_EXPIRY, fallback: DEFAULT_REFRESH_TOKEN_EXPIRY },
  ];
  for (const { name, value, fallback } of expiries) {
    const configured = given(value);
    // Unset is fine: config.ts applies the default below. Set but unparseable is not.
    if (!configured) continue;
    try {
      parseDurationToMs(configured);
    } catch {
      errors.push(
        `${name} is "${configured}", which is not a duration. Use a number followed by s, m, h or d, ` +
          `such as "${fallback}", or leave it unset to take that default.`,
      );
    }
  }

  const databaseUrl = given(env.DATABASE_URL);
  if (!databaseUrl) {
    // Development keeps the fallback in src/config.ts; production must say which database it means.
    if (production) {
      errors.push("DATABASE_URL is not set. In production it must be explicit: the development fallback must never be used.");
    }
  } else if (!describeDatabaseUrl(databaseUrl)) {
    errors.push("DATABASE_URL is not a usable postgresql:// connection string naming a host and a database.");
  }

  if (production && !given(env.SECRET_KEY)) {
    warnings.push('SECRET_KEY is not set, so the service-to-service "scoped-auth" header is disabled. No request can use it.');
  }

  // Diagnostic only: this does not decide which backend is used. voice-over.service.ts and
  // prayer-request.service.ts each make that choice independently, both by checking AUDIO_S3_BUCKET
  // themselves (see audioS3Bucket below, which reproduces that same check for reporting purposes).
  const bucket = audioS3Bucket(env);
  const awsAccessKeyId = given(env.AWS_ACCESS_KEY_ID);
  const awsSecretAccessKey = given(env.AWS_SECRET_ACCESS_KEY);
  const awsRegion = given(env.AWS_REGION);

  if (!bucket && (awsAccessKeyId || awsSecretAccessKey)) {
    warnings.push(
      "AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY are set but AUDIO_S3_BUCKET is not, so Bible and Prayer audio both " +
        "use local disk storage and these credentials go unused. Set AUDIO_S3_BUCKET to store recordings in S3.",
    );
  }

  if (bucket) {
    const incomplete: string[] = [];
    if (!awsRegion) incomplete.push("AWS_REGION");
    if (awsAccessKeyId && !awsSecretAccessKey) incomplete.push("AWS_SECRET_ACCESS_KEY");
    if (awsSecretAccessKey && !awsAccessKeyId) incomplete.push("AWS_ACCESS_KEY_ID");
    if (incomplete.length > 0) {
      const verb = incomplete.length > 1 ? "are" : "is";
      warnings.push(
        `AUDIO_S3_BUCKET is set but ${incomplete.join(" and ")} ${verb} missing, so S3 calls will fail unless ` +
          "credentials come from another source such as an IAM role.",
      );
    }
  }

  const testVoices = given(env.OFFLINE_VOICES_TEST_TRANSLATIONS);
  if (testVoices && isProduction(env) && !isDevServer(env)) {
    warnings.push("OFFLINE_VOICES_TEST_TRANSLATIONS is ignored in production: offline voices follow the rights switches only.");
  } else if (testVoices) {
    const listed = offlineVoicesTestTranslations(env);
    const which = listed.includes("*") ? "every translation" : listed.join(", ");
    const where = isDevServer(env) ? "On the dev server only" : "Development only";
    warnings.push(
      `Offline voices are on for testing in ${which} (OFFLINE_VOICES_TEST_TRANSLATIONS), whatever their rights switch says. ${where}.`,
    );
  }

  if (given(env.OFFLINE_VOICES_TEST_WITHOUT_AGREEMENT)) {
    if (offlineVoicesWithoutAgreement(env)) {
      const where = isDevServer(env) ? "On the dev server only" : "Development only";
      warnings.push(
        `Offline voices include recordings whose reader has not accepted the recording agreement (OFFLINE_VOICES_TEST_WITHOUT_AGREEMENT). ${where}.`,
      );
    } else if (isProduction(env) && !isDevServer(env)) {
      warnings.push("OFFLINE_VOICES_TEST_WITHOUT_AGREEMENT is ignored in production: offline voices need the reader's agreement.");
    }
  }

  // Push is optional: unset simply means no notifications (logged once at start by server.ts).
  // Set but unreadable is worth a warning, because it looks configured and sends nothing.
  const firebase = given(env.FIREBASE_SERVICE_ACCOUNT);
  const keyless = keylessConfigFromEnv(env);
  if (firebase) {
    try {
      parseServiceAccount(firebase);
    } catch (error) {
      warnings.push(
        keyless.config
          ? `${(error as Error).message} It is ignored: push notifications sign in without a key instead.`
          : `${(error as Error).message} Push notifications are off until it is fixed.`,
      );
    }
  }
  if (!keyless.config && keylessConfigured(env)) {
    warnings.push(
      `Firebase sign-in without a key is missing ${keyless.missing.join(", ")}, so it is not used.`,
    );
  }

  return { errors, warnings };
}

/** The target a started process will actually use, named without its credentials, for logging. */
export const describeDatabaseTarget = (env: NodeJS.ProcessEnv) => {
  const configured = given(env.DATABASE_URL);
  return configured ? describeDatabaseUrl(configured) ?? "<unparseable>" : "<the development fallback>";
};

/** AUDIO_S3_BUCKET only, trimmed the same way as the real switch in the two services that read it. */
const audioS3Bucket = (env: NodeJS.ProcessEnv) => given(env.AUDIO_S3_BUCKET);

/**
 * Which audio backend a started process will actually use, for logging. Reports only the bucket
 * name and region, which are not secrets - never a credential - and selects nothing itself.
 */
export const describeAudioStorageTarget = (env: NodeJS.ProcessEnv) => {
  const bucket = audioS3Bucket(env);
  if (!bucket) return "local disk";
  const region = given(env.AWS_REGION);
  return region ? `S3 ("${bucket}", region ${region})` : `S3 ("${bucket}", region not set)`;
};
