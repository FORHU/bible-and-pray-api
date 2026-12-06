/**
 * Child-process fixture for test/environment.spec.ts. Nothing imports it: it is run as a script, so
 * that src/config.ts is evaluated in a process whose environment the test controls. That module
 * reads process.env once, at import time, so the values it resolves cannot be observed any other
 * way — the module cache keeps the first answer for the life of the process.
 *
 * It is run from a directory with no .env file, so dotenv.config() finds nothing and only the
 * environment the test passed decides. Importing src/config opens no socket: it defines constants.
 *
 * Prints one line: "PROBE:" followed by JSON. Only the database *name* is reported, never a URL, a
 * host or a credential, and no token secret is reported at all.
 */

// A file with no static imports is a global script, not a module, and its top-level names would
// collide with the ambient ones. The import it needs is dynamic, hence the explicit marker.
export {};

const run = async () => {
  const config = await import("../../src/config");

  let databaseName: string;
  try {
    databaseName = decodeURIComponent(new URL(config.DATABASE_URL).pathname.replace(/^\//, ""));
  } catch {
    databaseName = "<unparseable>";
  }

  console.log(
    `PROBE:${JSON.stringify({
      accessTokenExpiry: config.ACCESS_TOKEN_EXPIRY,
      refreshTokenExpiry: config.REFRESH_TOKEN_EXPIRY,
      databaseName,
      // Presence only. The value is never printed.
      hasAccessTokenSecret: Boolean(config.ACCESS_TOKEN_SECRET),
    })}`,
  );
};

run().catch((error: unknown) => {
  console.log(`PROBE:${JSON.stringify({ error: `probe failed: ${(error as Error).message}` })}`);
  process.exitCode = 1;
});
