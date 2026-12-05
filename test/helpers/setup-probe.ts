/**
 * Child-process fixture for test/setup-env.spec.ts. Nothing imports it: it is run as a script, so
 * that test/setup.ts and the database guard are evaluated in a process whose environment and
 * working directory the test controls. Module-level load order can only be observed that way —
 * both modules decide once, at import time, and stay decided for the life of the process.
 *
 * Prints one line: "PROBE:" followed by JSON. Only database *names* are reported, never a URL, a
 * host or a credential.
 */

// This file has no static imports, and a file with none is a global script, not a module: its
// top-level names would collide with the ambient ones (`Report`, `run`). The imports it needs are
// dynamic, so that load order is under its control, hence the explicit marker.
export {};

/** The database name on its own, so nothing else from a connection string can be printed. */
const nameOf = (url: string | undefined) => {
  if (!url) return undefined;
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    return "<unparseable>";
  }
};

type Report = {
  /** The guard's decision: "skip", "run" or "refuse". */
  mode?: string;
  /** The database the suites would empty, when the decision is "run". */
  target?: string;
  /** The development database the guard captured and compared against. */
  development?: string;
  /** DATABASE_URL's database once test/setup.ts has had its turn. */
  afterSetup?: string;
  /** The database src/config resolves for the application under test. */
  appConfig?: string;
  /** The refusal, when test/setup.ts stopped the run. */
  error?: string;
};

const run = async () => {
  const report: Report = {};

  try {
    await import("../setup");
  } catch (error) {
    report.error = (error as Error).message;
  }

  // Imported after the attempt above so the decision is reported either way: the guard finishes
  // loading before test/setup.ts can throw, so this is the same module instance it consulted.
  const guard = await import("./test-database");
  const decision = guard.testDatabaseDecision;

  report.mode = decision.mode;
  report.development = nameOf(guard.developmentDatabaseUrl);
  report.afterSetup = nameOf(process.env.DATABASE_URL);

  if (decision.mode === "run") {
    report.target = nameOf(decision.target.url);
    // Only meaningful when the suites would run: the database the real app would reach. Imported
    // last, because src/config captures DATABASE_URL at import time.
    const config = await import("../../src/config");
    report.appConfig = nameOf(config.DATABASE_URL);
  }

  console.log(`PROBE:${JSON.stringify(report)}`);
};

run().catch((error: unknown) => {
  console.log(`PROBE:${JSON.stringify({ error: `probe failed: ${(error as Error).message}` })}`);
  process.exitCode = 1;
});
