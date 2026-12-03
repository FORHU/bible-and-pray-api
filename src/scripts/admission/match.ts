/** Verses per chapter, chapter 1 first: the shape of a book. */
export type Shape = number[];

export type MatchResult = {
  /** Canonical book id → provider folder, for every book matched without doubt (hand-made ones too). */
  matched: Map<string, string>;
  /** Folders that fit two or more books equally well, or picked a book another folder also picked. */
  ambiguous: { folder: string; candidates: string[] }[];
  /** Canonical books no folder was matched to. */
  missing: string[];
};

/**
 * How unlike two shapes are: 100 for each chapter one has and the other lacks, plus the difference
 * in verses, chapter by chapter. 0 means the same shape.
 */
export function distance(a: Shape, b: Shape): number {
  let d = Math.abs(a.length - b.length) * 100;
  for (let i = 0; i < Math.min(a.length, b.length); i++) d += Math.abs(a[i] - b[i]);
  return d;
}

/**
 * Matches each provider folder to the canonical book whose shape (taken from the English text) is
 * closest. [manual] (folder → book id) is applied first; its folder names may differ in Unicode
 * normalization from the provider's. A folder is ambiguous when two books fit it equally well, or
 * when another folder picked the same book: those need a hand-made entry.
 */
export function matchFolders(
  folders: Map<string, Shape>,
  canon: Map<string, Shape>,
  manual: Record<string, string> = {},
): MatchResult {
  const matched = new Map<string, string>();
  const byNfc = new Map([...folders.keys()].map(folder => [folder.normalize("NFC"), folder]));
  const handMapped = new Set<string>();
  for (const [given, bookId] of Object.entries(manual)) {
    const folder = byNfc.get(given.normalize("NFC"));
    if (folder === undefined) throw new Error(`Hand-mapped folder ${given} does not exist`);
    if (!canon.has(bookId)) throw new Error(`Hand-mapped book ${bookId} is not a canonical book`);
    matched.set(bookId, folder);
    handMapped.add(folder);
  }

  const ambiguous: MatchResult["ambiguous"] = [];
  const picks = new Map<string, string[]>();
  for (const [folder, shape] of folders) {
    if (handMapped.has(folder)) continue;
    let best = Infinity;
    let candidates: string[] = [];
    for (const [bookId, bookShape] of canon) {
      if (matched.has(bookId)) continue;
      const d = distance(shape, bookShape);
      if (d < best) {
        best = d;
        candidates = [bookId];
      } else if (d === best) {
        candidates.push(bookId);
      }
    }
    if (candidates.length === 1) picks.set(candidates[0], [...(picks.get(candidates[0]) ?? []), folder]);
    else ambiguous.push({ folder, candidates });
  }
  for (const [bookId, picked] of picks) {
    if (picked.length === 1) matched.set(bookId, picked[0]);
    else for (const folder of picked) ambiguous.push({ folder, candidates: [bookId] });
  }

  const missing = [...canon.keys()].filter(bookId => !matched.has(bookId));
  return { matched, ambiguous, missing };
}
