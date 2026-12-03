import crypto from "crypto";
import { PrismaClient } from "@prisma/client";
import { canonicalBooks, ChapterRef, findCanonicalBook, findTranslation, publicTranslation, Verse } from "../models/bible.model";
import { openKey, purchaseView, StoreErrors } from "../models/store.model";
import { storeRepository } from "../repositories/store.repository";
import { getPrisma } from "../utils/prisma";
import { isUniqueViolation } from "../utils/prisma-errors";
import { readChapter as defaultReadChapter } from "./bible.service";
import { configuredGateway } from "./payments";
import { InvalidWebhookSignature, PaymentGateway, PaymentStatus } from "./payments/payment-gateway";

type Deps = {
  db: () => PrismaClient;
  gateway: () => PaymentGateway | null;
  readChapter: (ref: ChapterRef) => Promise<Verse[]>;
};

/** Chapters fetched at once while building a download. */
const DOWNLOAD_CONCURRENCY = 6;

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Paid book downloads. Buying and downloading are separate: a purchase is a payment that, once the
 * provider confirms it server-side, creates the one entitlement a user has for a book; a download
 * only reads the entitlement and never creates a payment.
 */
export function createStoreService({ db, gateway, readChapter }: Deps) {
  const repo = () => storeRepository(db());

  async function ownPurchase(userId: string, purchaseId: string) {
    const purchase = await repo().purchase(purchaseId);
    // Someone else's purchase is reported exactly like a missing one.
    if (!purchase || purchase.userId !== userId) throw StoreErrors.purchaseNotFound();
    return purchase;
  }

  /**
   * Applies what the provider reported. Every transition is conditional on the current status, so
   * repeated or concurrent confirmations and webhooks change nothing twice.
   */
  async function settle(purchaseId: string, status: PaymentStatus) {
    for (let attempt = 0; ; attempt++) {
      try {
        await db().$transaction(async tx => {
          const r = storeRepository(tx);
          if (status === "succeeded") {
            if (!(await r.moveFromPending(purchaseId, "completed"))) return;
            const purchase = (await r.purchase(purchaseId))!;
            const existing = await r.entitlement(purchase.userId, purchase.bookId);
            if (!existing) await r.grant(purchase.userId, purchase.bookId, purchase.id);
            else if (existing.status === "revoked") await r.regrant(existing.id, purchase.id);
            // Already owned through another payment: never grant twice; it needs a refund.
            else await r.setStatus(purchase.id, "refund_required");
          } else if (status === "failed" || status === "cancelled") {
            await r.moveFromPending(purchaseId, status);
          } else if (status === "refunded") {
            if (await r.moveFromCompleted(purchaseId, "refunded")) await r.revokeFor(purchaseId);
          }
        });
        return;
      } catch (error) {
        // Two payments for one book completing at the same instant: the loser retries and then
        // sees the winner's entitlement.
        if (isUniqueViolation(error) && attempt === 0) continue;
        throw error;
      }
    }
  }

  return {
    async catalog(userId: string) {
      const [prices, owned, pending] = await Promise.all([repo().prices(), repo().activeEntitlements(userId), repo().pendingFor(userId)]);
      return canonicalBooks.map(book => {
        const price = prices.find(p => p.bookId === book.id);
        return {
          bookId: book.id,
          name: book.name,
          amountCents: price?.amountCents ?? null,
          currency: price?.currency ?? null,
          forSale: Boolean(price?.active),
          owned: owned.some(e => e.bookId === book.id),
          pendingPurchaseId: pending.find(p => p.bookId === book.id)?.id ?? null,
        };
      });
    },

    /** Books you own, for restoring access on a new device. */
    async entitlements(userId: string) {
      return (await repo().activeEntitlements(userId)).map(e => ({ bookId: e.bookId, purchaseId: e.purchaseId, grantedAt: e.grantedAt.toISOString() }));
    },

    async purchase(userId: string, bookId: string) {
      const book = findCanonicalBook(bookId);
      if (!book) throw StoreErrors.bookNotFound();
      const provider = gateway();
      if (!provider) throw StoreErrors.paymentsUnavailable();
      const price = await repo().price(bookId);
      if (!price?.active) throw StoreErrors.notForSale();
      if ((await repo().entitlement(userId, bookId))?.status === "active") throw StoreErrors.alreadyOwned();

      const resume = async () => {
        const pending = await repo().pendingPurchase(userId, bookId);
        return pending && { purchase: purchaseView(pending), checkout: { provider: pending.provider, paymentId: pending.providerPaymentId! } };
      };
      const inProgress = await resume();
      if (inProgress) return inProgress;

      // The provider payment is opened first so a purchase row never exists without one.
      const id = crypto.randomUUID();
      let payment;
      try {
        payment = await provider.createPayment({ purchaseId: id, amountCents: price.amountCents, currency: price.currency, description: `${book.name} (offline book)` });
      } catch {
        throw StoreErrors.providerFailed();
      }
      try {
        const created = await repo().createPurchase({
          id,
          userId,
          bookId,
          amountCents: price.amountCents,
          currency: price.currency,
          provider: provider.name,
          providerPaymentId: payment.paymentId,
          openKey: openKey(userId, bookId),
        });
        return { purchase: purchaseView(created), checkout: { provider: provider.name, paymentId: payment.paymentId, ...payment.clientData } };
      } catch (error) {
        // Another request opened this purchase a moment ago; the payment just made is never used.
        if (isUniqueViolation(error)) {
          const raced = await resume();
          if (raced) return raced;
        }
        throw error;
      }
    },

    /** Whether [paymentId] at [providerName] pays for one of [userId]'s purchases. */
    async ownsPayment(userId: string, providerName: string, paymentId: string) {
      return (await repo().purchaseByPayment(providerName, paymentId))?.userId === userId;
    },

    async getPurchase(userId: string, purchaseId: string) {
      return purchaseView(await ownPurchase(userId, purchaseId));
    },

    /** After the app's payment step: asks the provider, never the app, whether it was paid. */
    async confirm(userId: string, purchaseId: string, proof?: string) {
      const purchase = await ownPurchase(userId, purchaseId);
      if (purchase.status === "pending") {
        const provider = gateway();
        if (!provider || provider.name !== purchase.provider) throw StoreErrors.paymentsUnavailable();
        let status: PaymentStatus;
        try {
          status = await provider.fetchStatus(purchase.providerPaymentId!, proof);
        } catch {
          throw StoreErrors.providerFailed();
        }
        await settle(purchase.id, status);
      }
      return purchaseView((await repo().purchase(purchase.id))!);
    },

    async handleWebhook(providerName: string, rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
      const provider = gateway();
      if (!provider || provider.name !== providerName) throw StoreErrors.unknownProvider();
      let event;
      try {
        event = provider.parseWebhook(rawBody, headers);
      } catch (error) {
        if (error instanceof InvalidWebhookSignature || error instanceof SyntaxError) throw StoreErrors.invalidSignature();
        throw error;
      }
      const purchase = await repo().purchaseByPayment(provider.name, event.paymentId);
      if (!(await repo().recordEvent({ provider: provider.name, eventId: event.eventId, purchaseId: purchase?.id ?? null, status: event.status }))) {
        return { processed: false };
      }
      if (purchase) await settle(purchase.id, event.status);
      return { processed: true };
    },

    /** The whole book in one translation, for offline reading. Needs an active entitlement. */
    async download(userId: string, bookId: string, version: string) {
      const translation = findTranslation(version);
      const book = translation?.books.find(b => b.id === bookId);
      if (!translation || !book) throw StoreErrors.bookNotFound();
      if ((await repo().entitlement(userId, bookId))?.status !== "active") throw StoreErrors.notOwned();

      const numbers = Array.from({ length: book.chapters }, (_, i) => i + 1);
      const chapters = await mapLimited(numbers, DOWNLOAD_CONCURRENCY, async chapter => ({
        chapter,
        verses: await readChapter({ version, book: bookId, chapter }),
      }));
      return {
        format: "biblenprayer.book.v1",
        translation: publicTranslation(translation),
        book: { id: book.id, name: book.name, order: book.order, chapters: book.chapters },
        chapters,
        generatedAt: new Date().toISOString(),
      };
    },

    async setPrice(bookId: string, price: { amountCents: number; currency: string; active: boolean }) {
      if (!findCanonicalBook(bookId)) throw StoreErrors.bookNotFound();
      if (!Number.isInteger(price.amountCents) || price.amountCents < 0 || !/^[A-Z]{3}$/.test(price.currency)) throw StoreErrors.invalidPrice();
      const saved = await repo().setPrice(bookId, price);
      return { bookId, amountCents: saved.amountCents, currency: saved.currency, active: saved.active };
    },
  };
}

export type StoreService = ReturnType<typeof createStoreService>;

export default createStoreService({ db: getPrisma, gateway: configuredGateway, readChapter: defaultReadChapter });
