/**
 * Parses a short duration string (e.g. "30d", "15m") into milliseconds.
 *
 * `jwt.sign`'s `expiresIn` option accepts this format natively, but a
 * `RefreshToken.expiresAt` column needs a real `Date`, so this exists only
 * for that case.
 */
export function parseDurationToMs(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value);
  if (!match) throw new Error(`Invalid duration: ${value}`);

  const amount = Number(match[1]);
  const unitMs: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

  return amount * unitMs[match[2]];
}
