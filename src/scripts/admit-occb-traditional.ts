import fs from "fs";
import path from "path";
import { createOccbTraditionalCrosswalkIndex } from "./admission/occb-traditional-crosswalk";
import { parseVerifiedOccbTraditionalArchive } from "./admission/occb-traditional-import";

function main(): void {
  const [archivePath, ...extraArgs] = process.argv.slice(2);
  if (!archivePath || extraArgs.length > 0) {
    console.error("Usage: yarn translation:occb-traditional:admit -- <local-cmncbt-usfm.zip>");
    process.exitCode = 1;
    return;
  }

  let archive: Buffer;
  try {
    archive = fs.readFileSync(path.resolve(archivePath));
  } catch {
    console.error("Could not read the local OCCB Traditional ZIP archive.");
    process.exitCode = 1;
    return;
  }

  const corpus = parseVerifiedOccbTraditionalArchive(archive);
  const crosswalk = createOccbTraditionalCrosswalkIndex(corpus);
  console.log(`Verified ${corpus.metadata.name} (${corpus.metadata.eBibleId}), ${corpus.metadata.language}/${corpus.metadata.script}.`);
  console.log(`Archive: ${archive.byteLength} bytes, SHA-256 ${corpus.sha256}.`);
  console.log(`Admitted ${corpus.report.books} books, ${corpus.report.chapters} chapters, ${corpus.report.sourceRows} source rows, and ${corpus.report.rangeRows} range rows.`);
  console.log(`Crosswalk: ${crosswalk.expandedMappingEdgeCount} mapping edges covering ${crosswalk.mappedCanonicalReferenceCount} canonical references; ${crosswalk.sourceOnlyRows.length} source-only rows retained.`);
}

try {
  main();
} catch (error) {
  console.error(`OCCB Traditional admission failed: ${(error as Error).message}`);
  process.exitCode = 1;
}
