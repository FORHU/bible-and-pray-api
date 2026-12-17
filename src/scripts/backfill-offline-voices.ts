/**
 * Makes the compressed offline copy (and checksum) of every live voice-over that has none:
 * recordings made before offline voices existed, and ones whose copy failed.
 *
 *   yarn voices:offline:backfill
 *
 * Safe to run more than once and alongside the server: a recording that already has a copy is
 * skipped, and if two runs make the same one, only the first is kept. Needs ffmpeg on the PATH
 * (or FFMPEG_PATH). Recordings that fail 5 times are left for a person to look at.
 */
import voiceOvers from "../services/voice-over.service";
import { connectToDatabase, disconnectFromDatabase } from "../utils/prisma";

async function main() {
  await connectToDatabase();
  try {
    let made = 0;
    let failed = 0;
    for (;;) {
      const batch = await voiceOvers.makeMissingOfflineCopies({ limit: 50 });
      made += batch.made;
      failed += batch.attempted - batch.made;
      if (batch.attempted === 0) break;
      console.log(`Offline copies made so far: ${made} (failed attempts: ${failed}).`);
    }
    console.log(`Done. ${made} offline copies made, ${failed} failed attempts.`);
    if (failed) process.exitCode = 1;
  } finally {
    await disconnectFromDatabase();
  }
}

void main();
