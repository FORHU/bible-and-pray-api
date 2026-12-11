export type CircleReadingSetter = {
  userId: string;
  displayName: string;
};

export type CircleReadingSelectionView = {
  version: string;
  bookId: string;
  chapter: number;
  setBy: CircleReadingSetter;
  setAt: string;
  readCount: number;
};

/** A business-rule violation specific to a Circle's shared reading selection. */
export class CircleReadingError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CircleReadingError";
  }
}

export const CircleReadingErrors = {
  invalidReference: () =>
    new CircleReadingError(
      400,
      "circle_reading_invalid_reference",
      "That translation, book or chapter does not exist.",
    ),
};
