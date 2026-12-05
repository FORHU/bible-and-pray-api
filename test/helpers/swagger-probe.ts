/**
 * Child-process fixture for test/scripture-docs.spec.ts. Nothing imports it: it is run as a script,
 * so that the specification is assembled in a process whose working directory the test controls.
 *
 * No in-process test can do that. swagger-jsdoc resolves its route glob once, while
 * src/docs/swagger is being imported, and Node then serves the cached module for the rest of the
 * process — so changing the working directory afterwards and re-importing proves nothing.
 *
 * Prints one line: "PROBE:" followed by JSON holding the working directory and the documented
 * paths. Nothing else is reported, and no server, database or network is involved.
 */

// This file has no static imports, and a file with none is a global script rather than a module:
// its top-level names would collide with the ambient ones. The import it needs is dynamic, so that
// it happens after the working directory is already in place, hence the explicit marker.
export {};

void (async () => {
  try {
    const loaded = (await import("../../src/docs/swagger")).default as { paths?: Record<string, unknown> };
    console.log("PROBE:" + JSON.stringify({ cwd: process.cwd(), paths: Object.keys(loaded.paths ?? {}).sort() }));
  } catch (error) {
    console.log("PROBE:" + JSON.stringify({ error: (error as Error).message }));
  }
})();
