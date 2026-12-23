/**
 * The Philippine calendar day, for counters that reset at midnight in Manila rather than at
 * midnight wherever the server happens to run.
 *
 * The zone is resolved through the ICU database rather than by adding a fixed eight hours, so a
 * future offset change is picked up without touching this file. Manila has kept UTC+8 with no
 * daylight saving since 1978, so today the two agree.
 */
const MANILA = "Asia/Manila";

const FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: MANILA,
  hour12: false,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** The wall-clock reading in Manila at [at]. */
function wallClock(at: Date) {
  const fields: Record<string, number> = {};
  for (const part of FORMAT.formatToParts(at)) {
    if (part.type !== "literal") fields[part.type] = Number(part.value);
  }
  return fields as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/**
 * How far ahead of UTC Manila is at [at], in milliseconds (+8h today).
 *
 * Read the same instant as a Manila wall clock, then as a UTC one; the gap between them is the
 * offset. Both sides are taken to the whole second, which is all the formatter reports.
 */
function offsetMs(at: Date): number {
  const clock = wallClock(at);
  // Some ICU builds write midnight as hour 24 rather than 0.
  const asIfUtc = Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour % 24, clock.minute, clock.second);
  return asIfUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * The half-open UTC interval `[start, end)` covering the Manila calendar day that contains [at]:
 * from midnight at the start of that day to midnight at the start of the next one.
 *
 * Compare timestamps with `>= start` and `< end`, so an event at exactly midnight belongs to the
 * day beginning, never to the one ending.
 */
export function manilaDayBounds(at: Date): { start: Date; end: Date } {
  const offset = offsetMs(at);
  // Shifting by the offset puts the Manila wall clock into the UTC getters.
  const local = new Date(at.getTime() + offset);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const day = local.getUTCDate();
  return {
    start: new Date(Date.UTC(year, month, day) - offset),
    end: new Date(Date.UTC(year, month, day + 1) - offset),
  };
}
