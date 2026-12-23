import { PrismaClient } from "@prisma/client";
import { manilaDayBounds } from "../utils/manila-day.util";
import { getPrisma } from "../utils/prisma";

/** The three live counts behind Home's "Happening today" line. */
export type HomeStats = {
  /** Recordings of Bible verses that have not been removed, across every translation. */
  voicesTotal: number;
  /** Prayer requests opened during the current Manila calendar day. */
  requestsToday: number;
  /** Voice prayers people have given, across every request and round. */
  prayersTotal: number;
};

type Deps = { db: () => PrismaClient; now?: () => Date };

/**
 * Counts for Home, read straight from the tables rather than from any page of a list endpoint,
 * so they do not move when the caller pages or filters.
 *
 * What each one counts, and why:
 *
 * - `voicesTotal`: `voice_overs` where `live` is true. A migration CHECK ties the two together
 *   (`("status" = 'removed') = ("live" IS NULL)`), so this is exactly the recordings that have not
 *   been removed, flagged and under-review ones included, since those still play.
 * - `requestsToday`: `prayer_requests` created inside the Manila day. Circle boards live in
 *   `circle_prayer_requests`, a deliberately separate table that never appears on the global wall,
 *   so they are not counted here.
 * - `prayersTotal`: `prayer_voices` rows, one per person per round, enforced by a unique
 *   constraint, so nobody is counted twice for the same round. Expiring a recording only clears
 *   its `audio_key`; the row stays, so a prayer still counts once its audio is gone.
 */
export function createHomeStatsService({ db, now = () => new Date() }: Deps) {
  return {
    async stats(): Promise<HomeStats> {
      const { start, end } = manilaDayBounds(now());
      const [voicesTotal, requestsToday, prayersTotal] = await Promise.all([
        db().voiceOver.count({ where: { live: true } }),
        db().prayerRequest.count({ where: { createdAt: { gte: start, lt: end } } }),
        db().prayerVoice.count(),
      ]);
      return { voicesTotal, requestsToday, prayersTotal };
    },
  };
}

export type HomeStatsService = ReturnType<typeof createHomeStatsService>;

export default createHomeStatsService({ db: getPrisma });
