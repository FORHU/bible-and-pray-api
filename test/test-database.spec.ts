import { expect } from "chai";
import { describe, it } from "mocha";
import {
  DEFAULT_DEVELOPMENT_URL,
  decideTestDatabase,
  parseDatabaseUrl,
  sameDatabase,
  UnsafeTestDatabaseError,
} from "./helpers/test-database";

const DEV = "postgresql://bible_and_pray:pw@localhost:55432/bible_and_pray?schema=public";
const TEST = "postgresql://bible_and_pray:pw@localhost:55432/bible_and_pray_test?schema=public";

/** The decision with the development URL and NODE_ENV held steady unless a test says otherwise. */
const decide = (testDatabaseUrl?: string, over: { developmentDatabaseUrl?: string; nodeEnv?: string } = {}) =>
  decideTestDatabase({ testDatabaseUrl, developmentDatabaseUrl: DEV, nodeEnv: "test", ...over });

describe("parseDatabaseUrl", () => {
  it("reads host, port and database, defaulting the port to 5432", () => {
    expect(parseDatabaseUrl("postgresql://u:p@db.example.com/app_test")).to.include({
      host: "db.example.com",
      port: 5432,
      database: "app_test",
    });
  });

  it("normalises the local host aliases so they compare equal", () => {
    for (const host of ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]) {
      expect(parseDatabaseUrl(`postgresql://u:p@${host}:5432/app_test`).host).to.equal("localhost");
    }
  });

  it("rejects a URL that is not a postgres connection string", () => {
    expect(() => parseDatabaseUrl("mysql://u:p@localhost/app_test")).to.throw(UnsafeTestDatabaseError, /postgresql:\/\//);
  });

  it("rejects a URL that names no database", () => {
    expect(() => parseDatabaseUrl("postgresql://u:p@localhost:5432/")).to.throw(UnsafeTestDatabaseError, /does not name a database/);
  });

  it("rejects something that is not a URL at all", () => {
    expect(() => parseDatabaseUrl("bible_and_pray_test")).to.throw(UnsafeTestDatabaseError, /not a valid URL/);
  });
});

describe("sameDatabase", () => {
  it("ignores the schema and the credentials", () => {
    const a = parseDatabaseUrl("postgresql://one:1@localhost:5432/app_test?schema=public");
    const b = parseDatabaseUrl("postgresql://two:2@127.0.0.1:5432/app_test?schema=other");
    expect(sameDatabase(a, b)).to.equal(true);
  });

  it("tells apart two databases on the same server", () => {
    expect(sameDatabase(parseDatabaseUrl(DEV), parseDatabaseUrl(TEST))).to.equal(false);
  });
});

describe("decideTestDatabase", () => {
  it("skips when TEST_DATABASE_URL is unset or blank", () => {
    for (const value of [undefined, "", "   "]) {
      expect(decide(value).mode).to.equal("skip");
    }
  });

  it("runs against a disposable database on the development server", () => {
    const decision = decide(TEST);
    expect(decision.mode).to.equal("run");
    if (decision.mode !== "run") throw new Error("expected run");
    expect(decision.target.database).to.equal("bible_and_pray_test");
  });

  it("accepts the other ways a name can carry the word test", () => {
    for (const name of ["test", "test_db", "my-test-db", "app_test"]) {
      expect(decide(`postgresql://u:p@localhost:55432/${name}`).mode, name).to.equal("run");
    }
  });

  it("refuses a database that is not marked disposable", () => {
    const decision = decide("postgresql://u:p@localhost:55432/bible_and_pray");
    expect(decision.mode).to.equal("refuse");
    if (decision.mode !== "refuse") throw new Error("expected refuse");
    expect(decision.reason).to.match(/not marked as disposable/);
  });

  it("refuses a name that only contains the letters of test", () => {
    // "latest" and "testing" are not the word "test": neither opts a database in.
    for (const name of ["latest", "testing", "contest"]) {
      expect(decide(`postgresql://u:p@localhost:55432/${name}`).mode, name).to.equal("refuse");
    }
  });

  it("refuses the development database even when both URLs are given differently", () => {
    const decision = decide("postgresql://other:pw@127.0.0.1:55432/bible_and_pray?schema=public");
    expect(decision.mode).to.equal("refuse");
    if (decision.mode !== "refuse") throw new Error("expected refuse");
    expect(decision.reason).to.match(/not marked as disposable/);
  });

  it("refuses a disposable name that is nonetheless the development database", () => {
    const decision = decide(TEST, { developmentDatabaseUrl: "postgresql://u:p@127.0.0.1:55432/bible_and_pray_test" });
    expect(decision.mode).to.equal("refuse");
    if (decision.mode !== "refuse") throw new Error("expected refuse");
    expect(decision.reason).to.match(/both point at/);
  });

  it("refuses a production-like name even when it also says test", () => {
    for (const name of ["prod_test", "test_production", "staging_test", "live-test", "main_test", "test_backup"]) {
      const decision = decide(`postgresql://u:p@localhost:55432/${name}`);
      expect(decision.mode, name).to.equal("refuse");
      if (decision.mode !== "refuse") throw new Error("expected refuse");
      expect(decision.reason, name).to.match(/reads as a real environment/);
    }
  });

  it("refuses every protected word on its own and alongside test", () => {
    const protectedNames = [
      "prod_test", "production_test", "live_test", "staging_test", "release_test", "backup_test", "main_test",
      "test_prod", "test-live", "test_main", "prod-test", "test_release",
    ];
    for (const name of protectedNames) {
      const decision = decide(`postgresql://u:p@localhost:55432/${name}`);
      expect(decision.mode, name).to.equal("refuse");
      if (decision.mode !== "refuse") throw new Error("expected refuse");
      expect(decision.reason, name).to.match(/reads as a real environment/);
    }
  });

  it("does not mistake a protected word hidden inside an ordinary name", () => {
    // Each of these contains the letters of a protected word ("main" in domain, "live" in
    // delivery and olive, "release" in prerelease) but none of them names a real environment.
    for (const name of ["bible_and_pray_test", "domain_test", "delivery_test", "olive_test", "prerelease_test", "maintenance_test"]) {
      const decision = decide(`postgresql://u:p@localhost:55432/${name}`);
      expect(decision.mode, name).to.equal("run");
    }
  });

  it("is not fooled by the word test appearing outside the database name", () => {
    // Host and query string both say "test"; the database is "app", so it stays refused.
    const decision = decide("postgresql://u:p@prod.example.com/app?options=test&application_name=test");
    expect(decision.mode).to.equal("refuse");
    if (decision.mode !== "refuse") throw new Error("expected refuse");
    expect(decision.reason).to.match(/not marked as disposable/);
  });

  it("refuses to run in a production environment at all", () => {
    const decision = decide(TEST, { nodeEnv: "production" });
    expect(decision.mode).to.equal("refuse");
    if (decision.mode !== "refuse") throw new Error("expected refuse");
    expect(decision.reason).to.match(/NODE_ENV is "production"/);
  });

  it("refuses when the development URL cannot be parsed, so the two cannot be compared", () => {
    const decision = decide(TEST, { developmentDatabaseUrl: "not-a-url" });
    expect(decision.mode).to.equal("refuse");
    if (decision.mode !== "refuse") throw new Error("expected refuse");
    expect(decision.reason).to.match(/cannot be shown to be a different database/);
  });

  it("compares against config's fallback when DATABASE_URL is unset", () => {
    const fallback = parseDatabaseUrl(DEFAULT_DEVELOPMENT_URL);
    const decision = decide(`postgresql://u:p@${fallback.host}:${fallback.port}/${fallback.database}`, {
      developmentDatabaseUrl: undefined,
    });
    // The fallback database is not disposable, so it is refused on that ground first.
    expect(decision.mode).to.equal("refuse");
  });

  it("refuses a non-postgres URL", () => {
    expect(decide("redis://localhost:6379/0").mode).to.equal("refuse");
  });
});
