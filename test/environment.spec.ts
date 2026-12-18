import { expect } from "chai";
import { execFileSync } from "child_process";
import fs from "fs";
import { describe, it } from "mocha";
import os from "os";
import path from "path";
import {
  DEFAULT_ACCESS_TOKEN_EXPIRY,
  DEFAULT_REFRESH_TOKEN_EXPIRY,
  describeAudioStorageTarget,
  describeDatabaseTarget,
  validateEnvironment,
} from "../src/utils/environment";

/**
 * Pure unit tests. validateEnvironment reads nothing but its argument, so every case here is a
 * synthetic environment; no database is contacted and no server is started.
 *
 * Secrets appear only as sentinels, never real values, so that "is this string anywhere in the
 * output" is a meaningful question.
 */

const DB_PASSWORD_SENTINEL = "SENTINEL-DB-PASSWORD";
const SECRET_SENTINEL = "SENTINEL-TOKEN-SECRET";
const AWS_SECRET_SENTINEL = "SENTINEL-AWS-SECRET-KEY";

/** A production environment with nothing wrong with it. Cases below remove one piece at a time. */
const completeProduction = (): NodeJS.ProcessEnv => ({
  NODE_ENV: "production",
  ACCESS_TOKEN_SECRET: SECRET_SENTINEL,
  REFRESH_TOKEN_SECRET: SECRET_SENTINEL,
  ACCESS_TOKEN_EXPIRY: "15m",
  REFRESH_TOKEN_EXPIRY: "30d",
  SECRET_KEY: SECRET_SENTINEL,
  DATABASE_URL: `postgresql://dbuser:${DB_PASSWORD_SENTINEL}@db.internal:6543/app?schema=public`,
});

const without = (env: NodeJS.ProcessEnv, key: string): NodeJS.ProcessEnv => {
  const copy = { ...env };
  delete copy[key];
  return copy;
};

describe("validateEnvironment", () => {
  it("accepts a complete production environment without complaint", () => {
    expect(validateEnvironment(completeProduction())).to.deep.equal({ errors: [], warnings: [] });
  });

  it("warns, without the key, when FIREBASE_SERVICE_ACCOUNT is set but unreadable, and is quiet when it is unset or good", () => {
    const key = "-----BEGIN PRIVATE KEY-----SENTINEL-FIREBASE-KEY-----END PRIVATE KEY-----";
    const broken = validateEnvironment({ ...completeProduction(), FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ private_key: key }) });
    expect(broken.errors).to.deep.equal([]);
    expect(broken.warnings).to.have.length(1);
    expect(broken.warnings[0]).to.contain("Push notifications are off");
    expect(broken.warnings[0]).to.not.contain("SENTINEL-FIREBASE-KEY");

    const good = JSON.stringify({ project_id: "p", client_email: "e@p.iam.gserviceaccount.com", private_key: key });
    expect(validateEnvironment({ ...completeProduction(), FIREBASE_SERVICE_ACCOUNT: good })).to.deep.equal({ errors: [], warnings: [] });
  });

  it("refuses to start without either token secret, naming the one that is missing", () => {
    for (const name of ["ACCESS_TOKEN_SECRET", "REFRESH_TOKEN_SECRET"]) {
      const { errors, warnings } = validateEnvironment(without(completeProduction(), name));
      expect(errors, `${name} missing`).to.have.length(1);
      expect(errors[0]).to.contain(name);
      expect(warnings).to.deep.equal([]);
    }
  });

  it("treats a blank or whitespace-only secret as missing, not as a value", () => {
    for (const value of ["", "   ", "\t"]) {
      const { errors } = validateEnvironment({ ...completeProduction(), ACCESS_TOKEN_SECRET: value });
      expect(errors, `ACCESS_TOKEN_SECRET=${JSON.stringify(value)}`).to.have.length(1);
      expect(errors[0]).to.contain("ACCESS_TOKEN_SECRET");
    }
  });

  // One restart should reveal everything that is wrong, so the check never stops at the first fault.
  it("reports every problem at once rather than stopping at the first", () => {
    const { errors } = validateEnvironment({ NODE_ENV: "production", ACCESS_TOKEN_EXPIRY: "soon" });

    const mentioned = (name: string) => errors.some(error => error.includes(name));
    expect(mentioned("ACCESS_TOKEN_SECRET"), "ACCESS_TOKEN_SECRET").to.equal(true);
    expect(mentioned("REFRESH_TOKEN_SECRET"), "REFRESH_TOKEN_SECRET").to.equal(true);
    expect(mentioned("ACCESS_TOKEN_EXPIRY"), "ACCESS_TOKEN_EXPIRY").to.equal(true);
    expect(mentioned("DATABASE_URL"), "DATABASE_URL").to.equal(true);
    expect(errors).to.have.length(4);
  });

  it("never puts a secret or a password in anything it reports", () => {
    const environments: NodeJS.ProcessEnv[] = [
      completeProduction(),
      // Each of these makes the connection string itself the thing being complained about, which is
      // where a careless implementation would quote it back.
      { ...completeProduction(), DATABASE_URL: `mysql://dbuser:${DB_PASSWORD_SENTINEL}@db.internal:3306/app` },
      { ...completeProduction(), DATABASE_URL: `postgresql://dbuser:${DB_PASSWORD_SENTINEL}@db.internal:6543/` },
      { ...completeProduction(), DATABASE_URL: `not-a-url ${DB_PASSWORD_SENTINEL}` },
      { NODE_ENV: "production" },
      // AWS_SECRET_ACCESS_KEY alone should trigger the "credentials without a bucket" warning,
      // which is exactly where a careless implementation would quote the key back.
      { ...completeProduction(), AWS_SECRET_ACCESS_KEY: AWS_SECRET_SENTINEL },
      {
        ...completeProduction(),
        AUDIO_S3_BUCKET: "a-bucket",
        AWS_SECRET_ACCESS_KEY: AWS_SECRET_SENTINEL,
      },
    ];

    for (const env of environments) {
      const { errors, warnings } = validateEnvironment(env);
      for (const message of [...errors, ...warnings]) {
        expect(message, "a reported message contains a credential").to.not.contain(DB_PASSWORD_SENTINEL);
        expect(message, "a reported message contains a secret").to.not.contain(SECRET_SENTINEL);
        expect(message, "a reported message contains an AWS secret").to.not.contain(AWS_SECRET_SENTINEL);
      }
    }
  });

  it("rejects an expiry the duration parser cannot read, and says what the form is", () => {
    for (const value of ["15", "15x", "abc", "1.5m", "-5m", "15 m", "m15"]) {
      const { errors } = validateEnvironment({ ...completeProduction(), ACCESS_TOKEN_EXPIRY: value });
      expect(errors, `ACCESS_TOKEN_EXPIRY=${JSON.stringify(value)}`).to.have.length(1);
      expect(errors[0]).to.contain("ACCESS_TOKEN_EXPIRY");
      expect(errors[0]).to.contain(DEFAULT_ACCESS_TOKEN_EXPIRY);
    }

    const refresh = validateEnvironment({ ...completeProduction(), REFRESH_TOKEN_EXPIRY: "30" });
    expect(refresh.errors).to.have.length(1);
    expect(refresh.errors[0]).to.contain("REFRESH_TOKEN_EXPIRY");
    expect(refresh.errors[0]).to.contain(DEFAULT_REFRESH_TOKEN_EXPIRY);
  });

  it("accepts every unit the parser accepts", () => {
    for (const value of ["30s", "15m", "12h", "30d", "1s"]) {
      const { errors } = validateEnvironment({ ...completeProduction(), ACCESS_TOKEN_EXPIRY: value });
      expect(errors, `ACCESS_TOKEN_EXPIRY=${value}`).to.deep.equal([]);
    }
  });

  it("lets an absent expiry through, because config.ts defaults it", () => {
    let env = without(completeProduction(), "ACCESS_TOKEN_EXPIRY");
    env = without(env, "REFRESH_TOKEN_EXPIRY");
    expect(validateEnvironment(env)).to.deep.equal({ errors: [], warnings: [] });
    expect(DEFAULT_ACCESS_TOKEN_EXPIRY).to.equal("15m");
    expect(DEFAULT_REFRESH_TOKEN_EXPIRY).to.equal("30d");
  });

  it("requires DATABASE_URL in production, so a release cannot reach the development fallback", () => {
    const { errors } = validateEnvironment(without(completeProduction(), "DATABASE_URL"));
    expect(errors).to.have.length(1);
    expect(errors[0]).to.contain("DATABASE_URL");
  });

  it("keeps the development fallback: outside production an absent DATABASE_URL is fine", () => {
    for (const NODE_ENV of ["development", "test", undefined]) {
      const { errors, warnings } = validateEnvironment({
        NODE_ENV,
        ACCESS_TOKEN_SECRET: SECRET_SENTINEL,
        REFRESH_TOKEN_SECRET: SECRET_SENTINEL,
      });
      expect(errors, `NODE_ENV=${String(NODE_ENV)}`).to.deep.equal([]);
      expect(warnings, `NODE_ENV=${String(NODE_ENV)}`).to.deep.equal([]);
    }
  });

  it("rejects a DATABASE_URL that is set but unusable, in any environment", () => {
    const unusable = [
      "not-a-url",
      "mysql://dbuser:pw@db.internal:3306/app",
      "postgresql://db.internal:6543/",
      "postgresql:///app",
      "",
    ];

    for (const DATABASE_URL of unusable) {
      // "" counts as unset, which in production is its own error; either way it is reported.
      const { errors } = validateEnvironment({ ...completeProduction(), DATABASE_URL });
      expect(errors, `DATABASE_URL=${JSON.stringify(DATABASE_URL)}`).to.have.length(1);
      expect(errors[0]).to.contain("DATABASE_URL");
    }
  });

  // decodeURIComponent throws a URIError on a malformed escape, and it used to sit outside the
  // try that guarded `new URL`, so these URLs made validateEnvironment throw rather than return.
  // It runs before startApplication's try/catch, so that surfaced as an unhandled rejection in
  // `void start()` instead of a clear refusal to start.
  it("reports malformed percent-encoding in DATABASE_URL instead of throwing", () => {
    const malformed = [
      "postgresql://db.internal:6543/%ZZ",
      "postgresql://db.internal:6543/%",
      "postgresql://db.internal:6543/app%E0%A4%A",
      "postgresql://db.internal:6543/%C0%80",
      "postgresql://db.internal:6543/%ED%A0%80",
    ];

    for (const DATABASE_URL of malformed) {
      const env = { ...completeProduction(), DATABASE_URL };
      expect(() => validateEnvironment(env), `DATABASE_URL=${DATABASE_URL}`).to.not.throw();

      const { errors } = validateEnvironment(env);
      expect(errors, `DATABASE_URL=${DATABASE_URL}`).to.have.length(1);
      expect(errors[0]).to.contain("DATABASE_URL");
    }
  });

  // The fix must not reject encoding that is merely unusual: a database name may legitimately
  // carry an escaped space or a multi-byte character.
  it("still accepts well-formed percent-encoding in the database name", () => {
    for (const DATABASE_URL of [
      "postgresql://db.internal:6543/ok%20name",
      "postgresql://db.internal:6543/%E4%B8%AD",
    ]) {
      expect(validateEnvironment({ ...completeProduction(), DATABASE_URL }).errors, DATABASE_URL).to.deep.equal([]);
    }
  });

  it("accepts both postgres schemes Prisma accepts", () => {
    for (const scheme of ["postgresql", "postgres"]) {
      const { errors } = validateEnvironment({
        ...completeProduction(),
        DATABASE_URL: `${scheme}://dbuser:pw@db.internal:6543/app?schema=public`,
      });
      expect(errors, scheme).to.deep.equal([]);
    }
  });

  it("warns about a missing SECRET_KEY in production but does not block the start", () => {
    const { errors, warnings } = validateEnvironment(without(completeProduction(), "SECRET_KEY"));
    expect(errors).to.deep.equal([]);
    expect(warnings).to.have.length(1);
    expect(warnings[0]).to.contain("SECRET_KEY");
  });

  it("says nothing about SECRET_KEY outside production", () => {
    const { errors, warnings } = validateEnvironment({
      ACCESS_TOKEN_SECRET: SECRET_SENTINEL,
      REFRESH_TOKEN_SECRET: SECRET_SENTINEL,
    });
    expect(errors).to.deep.equal([]);
    expect(warnings).to.deep.equal([]);
  });

  it("says nothing about AWS or audio storage when neither a bucket nor credentials are configured", () => {
    expect(validateEnvironment(completeProduction())).to.deep.equal({ errors: [], warnings: [] });
  });

  it("warns when AWS credentials are set but AUDIO_S3_BUCKET is not, without blocking the start", () => {
    for (const partial of [
      { AWS_ACCESS_KEY_ID: "id-only" },
      { AWS_SECRET_ACCESS_KEY: AWS_SECRET_SENTINEL },
      { AWS_ACCESS_KEY_ID: "id", AWS_SECRET_ACCESS_KEY: AWS_SECRET_SENTINEL, AWS_REGION: "us-east-1" },
    ]) {
      const { errors, warnings } = validateEnvironment({ ...completeProduction(), ...partial });
      expect(errors, JSON.stringify(partial)).to.deep.equal([]);
      expect(warnings, JSON.stringify(partial)).to.have.length(1);
      expect(warnings[0]).to.contain("AUDIO_S3_BUCKET");
    }
  });

  it("warns when AUDIO_S3_BUCKET is set without AWS_REGION", () => {
    const { errors, warnings } = validateEnvironment({ ...completeProduction(), AUDIO_S3_BUCKET: "my-bucket" });
    expect(errors).to.deep.equal([]);
    expect(warnings).to.have.length(1);
    expect(warnings[0]).to.contain("AUDIO_S3_BUCKET");
    expect(warnings[0]).to.contain("AWS_REGION");
  });

  it("warns when AUDIO_S3_BUCKET is set with only one of the two AWS credential variables", () => {
    const base = { ...completeProduction(), AUDIO_S3_BUCKET: "my-bucket", AWS_REGION: "us-east-1" };

    const accessKeyOnly = validateEnvironment({ ...base, AWS_ACCESS_KEY_ID: "id-only" });
    expect(accessKeyOnly.warnings).to.have.length(1);
    expect(accessKeyOnly.warnings[0]).to.contain("AWS_SECRET_ACCESS_KEY");

    const secretOnly = validateEnvironment({ ...base, AWS_SECRET_ACCESS_KEY: AWS_SECRET_SENTINEL });
    expect(secretOnly.warnings).to.have.length(1);
    expect(secretOnly.warnings[0]).to.contain("AWS_ACCESS_KEY_ID");
  });

  it("says nothing about AWS when AUDIO_S3_BUCKET and full AWS configuration are both set", () => {
    const { errors, warnings } = validateEnvironment({
      ...completeProduction(),
      AUDIO_S3_BUCKET: "my-bucket",
      AWS_REGION: "us-east-1",
      AWS_ACCESS_KEY_ID: "id",
      AWS_SECRET_ACCESS_KEY: AWS_SECRET_SENTINEL,
    });
    expect(errors).to.deep.equal([]);
    expect(warnings).to.deep.equal([]);
  });

  it("says nothing about AWS when AUDIO_S3_BUCKET is set with neither credential variable, since an IAM role may supply them", () => {
    const { errors, warnings } = validateEnvironment({
      ...completeProduction(),
      AUDIO_S3_BUCKET: "my-bucket",
      AWS_REGION: "us-east-1",
    });
    expect(errors).to.deep.equal([]);
    expect(warnings).to.deep.equal([]);
  });

  it("recognises production however NODE_ENV is spelled or spaced", () => {
    for (const NODE_ENV of ["production", "PRODUCTION", " production ", "Production"]) {
      const { errors } = validateEnvironment({
        NODE_ENV,
        ACCESS_TOKEN_SECRET: SECRET_SENTINEL,
        REFRESH_TOKEN_SECRET: SECRET_SENTINEL,
      });
      expect(errors, `NODE_ENV=${JSON.stringify(NODE_ENV)}`).to.have.length(1);
      expect(errors[0]).to.contain("DATABASE_URL");
    }
  });
});

describe("describeDatabaseTarget", () => {
  it("names the host, port and database but never the credentials", () => {
    const target = describeDatabaseTarget({
      DATABASE_URL: `postgresql://dbuser:${DB_PASSWORD_SENTINEL}@db.internal:6543/app?schema=public`,
    });
    expect(target).to.equal("db.internal:6543/app");
    expect(target).to.not.contain(DB_PASSWORD_SENTINEL);
    expect(target).to.not.contain("dbuser");
  });

  it("says so plainly when the fallback would be used, and when the URL cannot be read", () => {
    expect(describeDatabaseTarget({})).to.equal("<the development fallback>");
    expect(describeDatabaseTarget({ DATABASE_URL: `nonsense ${DB_PASSWORD_SENTINEL}` })).to.equal("<unparseable>");
  });

  it("falls back rather than throwing when the path has malformed percent-encoding", () => {
    const malformed = [
      "postgresql://db.internal:6543/%ZZ",
      "postgresql://db.internal:6543/%",
      "postgresql://db.internal:6543/app%E0%A4%A",
      "postgresql://db.internal:6543/%C0%80",
      "postgresql://db.internal:6543/%ED%A0%80",
    ];

    for (const DATABASE_URL of malformed) {
      expect(() => describeDatabaseTarget({ DATABASE_URL }), DATABASE_URL).to.not.throw();
      expect(describeDatabaseTarget({ DATABASE_URL }), DATABASE_URL).to.equal("<unparseable>");
    }
  });

  it("decodes a well-formed escape in the database name", () => {
    expect(describeDatabaseTarget({ DATABASE_URL: "postgresql://db.internal:6543/ok%20name" })).to.equal(
      "db.internal:6543/ok name",
    );
  });

  it("assumes the default PostgreSQL port when the URL leaves it out", () => {
    expect(describeDatabaseTarget({ DATABASE_URL: "postgresql://dbuser:pw@db.internal/app" })).to.equal(
      "db.internal:5432/app",
    );
  });
});

describe("describeAudioStorageTarget", () => {
  it("says local disk when AUDIO_S3_BUCKET is not set", () => {
    expect(describeAudioStorageTarget({})).to.equal("local disk");
    expect(describeAudioStorageTarget({ AUDIO_S3_BUCKET: "" })).to.equal("local disk");
    expect(describeAudioStorageTarget({ AUDIO_S3_BUCKET: "   " })).to.equal("local disk");
  });

  it("names the bucket and region when AUDIO_S3_BUCKET is set", () => {
    expect(describeAudioStorageTarget({ AUDIO_S3_BUCKET: "my-bucket", AWS_REGION: "us-east-1" })).to.equal(
      'S3 ("my-bucket", region us-east-1)',
    );
  });

  it("names the bucket without a region when AWS_REGION is not set", () => {
    expect(describeAudioStorageTarget({ AUDIO_S3_BUCKET: "my-bucket" })).to.equal('S3 ("my-bucket", region not set)');
  });

  it("never contains an AWS credential", () => {
    const target = describeAudioStorageTarget({
      AUDIO_S3_BUCKET: "my-bucket",
      AWS_REGION: "us-east-1",
      AWS_ACCESS_KEY_ID: "id",
      AWS_SECRET_ACCESS_KEY: AWS_SECRET_SENTINEL,
    });
    expect(target).to.not.contain(AWS_SECRET_SENTINEL);
  });
});

/**
 * The checks above prove the rules. These prove the module the application actually imports obeys
 * them, which is a separate question: src/config.ts reads process.env once at import time, so the
 * only way to see what it resolves under a given environment is to import it in a fresh process.
 *
 * Each runs from an empty directory, so dotenv.config() finds no .env and the environment passed
 * here is the whole truth. Importing src/config defines constants; it opens no connection.
 */
describe("The configuration the application resolves", function () {
  // Each case starts a Node process and loads ts-node, which takes longer than mocha's 2s default.
  this.timeout(30_000);

  const probe = (env: NodeJS.ProcessEnv) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "config-probe-"));
    try {
      const output = execFileSync(
        process.execPath,
        ["-r", path.join(__dirname, "..", "node_modules", "ts-node", "register"), path.join(__dirname, "helpers", "config-probe.ts")],
        {
          cwd,
          encoding: "utf8",
          env: {
            ...env,
            PATH: process.env.PATH,
            // ts-node needs the real tsconfig, which is not in the empty working directory.
            TS_NODE_PROJECT: path.join(__dirname, "..", "tsconfig.json"),
            // The probe is typechecked by `tsc -p tsconfig.test.json`; this only has to run it.
            TS_NODE_TRANSPILE_ONLY: "true",
          },
        },
      );

      const line = output.split(/\r?\n/).find(text => text.startsWith("PROBE:"));
      expect(line, `the probe printed no result:\n${output}`).to.be.a("string");
      return JSON.parse((line as string).slice("PROBE:".length)) as Record<string, unknown>;
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  };

  it("applies the 15m and 30d defaults when the expiries are not set", () => {
    const report = probe({ ACCESS_TOKEN_SECRET: SECRET_SENTINEL, REFRESH_TOKEN_SECRET: SECRET_SENTINEL });

    expect(report.error, "the probe failed").to.equal(undefined);
    expect(report.accessTokenExpiry).to.equal(DEFAULT_ACCESS_TOKEN_EXPIRY);
    expect(report.refreshTokenExpiry).to.equal(DEFAULT_REFRESH_TOKEN_EXPIRY);
    expect(report.hasAccessTokenSecret).to.equal(true);
  });

  it("prefers a configured expiry over the default", () => {
    const report = probe({ ACCESS_TOKEN_EXPIRY: "45s", REFRESH_TOKEN_EXPIRY: "7d" });

    expect(report.accessTokenExpiry).to.equal("45s");
    expect(report.refreshTokenExpiry).to.equal("7d");
  });

  // Why DATABASE_URL has to be required in production rather than merely recommended: the fallback
  // is silent, so without the check a release would connect to a localhost database.
  it("falls back to a local database when DATABASE_URL is unset, which is what the check prevents", () => {
    expect(probe({}).databaseName).to.equal("bible_and_pray");
    expect(probe({ DATABASE_URL: "postgresql://dbuser:pw@db.internal:6543/app?schema=public" }).databaseName).to.equal("app");
  });
});
