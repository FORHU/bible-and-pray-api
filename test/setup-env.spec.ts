import { expect } from "chai";
import { execFileSync } from "child_process";
import fs from "fs";
import { after, before, describe, it } from "mocha";
import os from "os";
import path from "path";

/**
 * Proves the load order in test/setup.ts, which no in-process test can: the guard and the setup
 * module each decide once, at import time, so the only way to vary `.env`, the shell environment
 * and the working directory is to evaluate them in a child process.
 *
 * Every URL here is synthetic — host localhost, port 65432, credentials u:p — and each case writes
 * its own `.env` into a fresh temporary directory. The repository's own `.env` is never read (the
 * child's working directory is the temporary one, which is where dotenv looks) and never written.
 * No database is contacted: the guard decides before anything connects, and these targets do not
 * exist.
 */

const REPO = path.resolve(__dirname, "..");
const PROBE = path.join(REPO, "test", "helpers", "setup-probe.ts");
const TS_NODE_REGISTER = path.join(REPO, "node_modules", "ts-node", "register");

/** Synthetic, and on a port nothing local listens on. */
const url = (database: string) => `postgresql://u:p@localhost:65432/${database}?schema=public`;

/** The database name DEFAULT_DEVELOPMENT_URL falls back to, which must not be what gets compared. */
const FALLBACK_DATABASE = "bible_and_pray";

type Probe = {
  mode?: string;
  target?: string;
  development?: string;
  afterSetup?: string;
  appConfig?: string;
  error?: string;
};

let dir: string;

/** Runs the probe with a `.env` of its own and an environment of its own, and returns its report. */
const probe = (envFile: Record<string, string>, shell: Record<string, string> = {}): Probe => {
  const contents = Object.entries(envFile)
    .map(([key, value]) => `${key}="${value}"`)
    .join("\n");
  fs.writeFileSync(path.join(dir, ".env"), `${contents}\n`, "utf8");

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "test",
    TS_NODE_PROJECT: path.join(REPO, "tsconfig.json"),
    // The guard is typechecked by `tsc -p tsconfig.test.json`; this only has to run it.
    TS_NODE_TRANSPILE_ONLY: "true",
  };
  // Whatever the developer exported to run this suite must not leak into the case under test.
  delete env.DATABASE_URL;
  delete env.TEST_DATABASE_URL;
  Object.assign(env, shell);

  const stdout = execFileSync(process.execPath, ["-r", TS_NODE_REGISTER, PROBE], {
    cwd: dir, // so dotenv finds this case's .env and never the repository's
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  const line = stdout.split(/\r?\n/).find((candidate) => candidate.startsWith("PROBE:"));
  if (!line) throw new Error(`the probe printed no report:\n${stdout}`);
  return JSON.parse(line.slice("PROBE:".length)) as Probe;
};

describe("test/setup.ts environment loading", function () {
  this.timeout(180_000);

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bnp-setup-env-"));
  });

  after(() => {
    // This suite's own temporary directory, and nothing else.
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("with both URLs configured only in .env", () => {
    let report: Probe;

    before(() => {
      report = probe({ DATABASE_URL: url("synthetic_dev"), TEST_DATABASE_URL: url("synthetic_dev_test") });
    });

    it("sees a TEST_DATABASE_URL that is set only in .env", () => {
      // Before dotenv was loaded first this was invisible, and the database-backed suites went
      // quietly pending while the run still reported success.
      expect(report.error, report.error).to.equal(undefined);
      expect(report.mode).to.equal("run");
      expect(report.target).to.equal("synthetic_dev_test");
    });

    it("compares against the development URL from .env, not the hardcoded fallback", () => {
      expect(report.development).to.equal("synthetic_dev");
      expect(report.development).to.not.equal(FALLBACK_DATABASE);
    });

    it("points the application at the test database, not the development one", () => {
      expect(report.afterSetup).to.equal("synthetic_dev_test");
      expect(report.appConfig).to.equal("synthetic_dev_test");
    });
  });

  it("lets a TEST_DATABASE_URL from the shell win over .env", () => {
    const report = probe(
      { DATABASE_URL: url("synthetic_dev"), TEST_DATABASE_URL: url("synthetic_dev_test") },
      { TEST_DATABASE_URL: url("shell_test") },
    );
    expect(report.mode).to.equal("run");
    expect(report.target).to.equal("shell_test");
  });

  it("lets a DATABASE_URL from the shell win over .env", () => {
    const report = probe(
      { DATABASE_URL: url("synthetic_dev"), TEST_DATABASE_URL: url("synthetic_dev_test") },
      { DATABASE_URL: url("shell_dev") },
    );
    expect(report.development).to.equal("shell_dev");
    expect(report.mode).to.equal("run");
  });

  it("refuses an encoded Prisma host override before exposing a test connection target", () => {
    const report = probe(
      { DATABASE_URL: url("synthetic_dev") },
      { TEST_DATABASE_URL: "postgresql://u:p@localhost:65432/synthetic_dev_test?schema=public&%68ost=%2Fvar%2Frun%2Fpostgresql" },
    );

    expect(report.mode).to.equal("refuse");
    expect(report.error).to.match(/PostgreSQL target options/);
    expect(report.target).to.equal(undefined);
    expect(report.appConfig).to.equal(undefined);
    expect(report.afterSetup).to.equal("synthetic_dev");
  });

  it("refuses a development database that is itself named with the word test", () => {
    // The case the hardcoded fallback could not catch, in its most dangerous shape: the test URL
    // comes from the shell, so it is seen either way, while the development URL is only in `.env`.
    // That database carries "test", so it satisfies the disposable check on its own, and it is the
    // very same database as the target. Compared against the fallback it looks like a different
    // host and port, the decision comes back "run", and the suites truncate the developer's own
    // database; only the real `.env` value tells them apart.
    const report = probe({ DATABASE_URL: url("synthetic_test") }, { TEST_DATABASE_URL: url("synthetic_test") });
    expect(report.mode).to.equal("refuse");
    expect(report.error, "test/setup.ts must stop the run").to.match(/both point at/);
    expect(report.development, "the comparison must use .env, not the fallback").to.equal("synthetic_test");
    expect(report.afterSetup, "DATABASE_URL must not have been redirected").to.equal("synthetic_test");
  });

  it("skips when neither .env nor the shell configures a test database", () => {
    const report = probe({ DATABASE_URL: url("synthetic_dev") });
    expect(report.mode).to.equal("skip");
    expect(report.error).to.equal(undefined);
    expect(report.target).to.equal(undefined);
  });
});
