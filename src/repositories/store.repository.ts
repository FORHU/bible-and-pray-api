import { PurchaseStatus } from "@prisma/client";
import { isUniqueViolation } from "../utils/prisma-errors";
import { Db } from "./voice-over.repository";

/** The only code that reads and writes prices, purchases, entitlements and payment events. */
export const storeRepository = (db: Db) => ({
  prices() {
    return db.bookPrice.findMany();
  },

  price(bookId: string) {
    return db.bookPrice.findUnique({ where: { bookId } });
  },

  setPrice(bookId: string, price: { amountCents: number; currency: string; active: boolean }) {
    return db.bookPrice.upsert({ where: { bookId }, create: { bookId, ...price }, update: price });
  },

  purchase(id: string) {
    return db.bookPurchase.findUnique({ where: { id } });
  },

  purchaseByPayment(provider: string, providerPaymentId: string) {
    return db.bookPurchase.findUnique({ where: { provider_providerPaymentId: { provider, providerPaymentId } } });
  },

  pendingPurchase(userId: string, bookId: string) {
    return db.bookPurchase.findFirst({ where: { userId, bookId, status: "pending" } });
  },

  pendingFor(userId: string) {
    return db.bookPurchase.findMany({ where: { userId, status: "pending" }, select: { id: true, bookId: true } });
  },

  createPurchase(data: {
    id: string;
    userId: string;
    bookId: string;
    amountCents: number;
    currency: string;
    provider: string;
    providerPaymentId: string;
    openKey: string;
  }) {
    return db.bookPurchase.create({ data });
  },

  /** pending → [to], releasing the open key. False when it was no longer pending. */
  async moveFromPending(id: string, to: PurchaseStatus) {
    const data = to === "completed" ? { status: to, openKey: null, completedAt: new Date() } : { status: to, openKey: null };
    return (await db.bookPurchase.updateMany({ where: { id, status: "pending" }, data })).count === 1;
  },

  async moveFromCompleted(id: string, to: PurchaseStatus) {
    return (await db.bookPurchase.updateMany({ where: { id, status: "completed" }, data: { status: to } })).count === 1;
  },

  setStatus(id: string, status: PurchaseStatus) {
    return db.bookPurchase.update({ where: { id }, data: { status } });
  },

  entitlement(userId: string, bookId: string) {
    return db.bookEntitlement.findUnique({ where: { userId_bookId: { userId, bookId } } });
  },

  activeEntitlements(userId: string) {
    return db.bookEntitlement.findMany({ where: { userId, status: "active" }, orderBy: { grantedAt: "asc" } });
  },

  grant(userId: string, bookId: string, purchaseId: string) {
    return db.bookEntitlement.create({ data: { userId, bookId, purchaseId } });
  },

  regrant(id: string, purchaseId: string) {
    return db.bookEntitlement.update({ where: { id }, data: { status: "active", purchaseId, grantedAt: new Date(), revokedAt: null } });
  },

  revokeFor(purchaseId: string) {
    return db.bookEntitlement.updateMany({ where: { purchaseId, status: "active" }, data: { status: "revoked", revokedAt: new Date() } });
  },

  /** Records a provider event. False when it was already recorded (a repeated callback). */
  async recordEvent(data: { provider: string; eventId: string; purchaseId: string | null; status: string }) {
    try {
      await db.paymentEvent.create({ data });
      return true;
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  },
});
