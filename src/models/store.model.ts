/** A rule an offline download request broke. `message` is shown to the user as is. */
export class StoreError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const StoreErrors = {
  bookNotFound: () => new StoreError(404, "not_found", "Book not found."),
  offlineVoicesUnavailable: () =>
    new StoreError(409, "offline_voices_unavailable", "Voices for this translation can't be downloaded for offline listening yet."),
};
