import type { BookPurchase, PurchaseStatus } from "@prisma/client";

/** A rule a store request broke. `message` is shown to the user as is. */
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
  purchaseNotFound: () => new StoreError(404, "not_found", "Purchase not found."),
  notForSale: () => new StoreError(409, "not_for_sale", "This book is not available for purchase right now."),
  alreadyOwned: () =>
    new StoreError(409, "already_owned", "You already own this book. You can download it again without purchasing it."),
  notOwned: () => new StoreError(403, "not_owned", "Purchase this book to download it."),
  paymentsUnavailable: () => new StoreError(503, "payments_unavailable", "Payments are not available yet. Please try again later."),
  providerFailed: () => new StoreError(502, "payment_provider_error", "The payment provider could not be reached. Please try again."),
  unknownProvider: () => new StoreError(404, "unknown_provider", "Unknown payment provider."),
  invalidSignature: () => new StoreError(400, "invalid_signature", "Invalid webhook signature."),
  offlineVoicesUnavailable: () =>
    new StoreError(409, "offline_voices_unavailable", "Voices for this translation can't be downloaded for offline listening yet."),
  invalidPrice: () => new StoreError(400, "invalid_price", "A price needs a whole number of cents and a three-letter currency code."),
};

export type PurchaseView = {
  id: string;
  bookId: string;
  amountCents: number;
  currency: string;
  status: PurchaseStatus;
  provider: string;
  createdAt: string;
  completedAt: string | null;
};

export const purchaseView = (p: BookPurchase): PurchaseView => ({
  id: p.id,
  bookId: p.bookId,
  amountCents: p.amountCents,
  currency: p.currency,
  status: p.status,
  provider: p.provider,
  createdAt: p.createdAt.toISOString(),
  completedAt: p.completedAt?.toISOString() ?? null,
});

/** "<userId>:<bookId>": held by a user's one pending purchase of a book. */
export const openKey = (userId: string, bookId: string) => `${userId}:${bookId}`;
