import { expect } from "chai";
import { it } from "mocha";
import { ChapterRef, Verse } from "../src/models/bible.model";
import { StoreError } from "../src/models/store.model";
import { SandboxGateway } from "../src/services/payments/sandbox.gateway";
import { createStoreService } from "../src/services/store.service";
import { createUser, describeDb } from "./helpers/db";

const readChapter = async (ref: ChapterRef): Promise<Verse[]> => [
  { verse: 1, text: `${ref.book} ${ref.chapter}:1` },
  { verse: 2, text: `${ref.book} ${ref.chapter}:2` },
];

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof StoreError) return error;
    throw error;
  }
  throw new Error("expected a StoreError");
}

describeDb("Store service", ({ db }) => {
  let gateway: SandboxGateway;
  let reads: number;
  const store = (withGateway = true) =>
    createStoreService({
      db,
      gateway: () => (withGateway ? gateway : null),
      readChapter: async ref => {
        reads++;
        return readChapter(ref);
      },
    });

  beforeEach(async () => {
    gateway = new SandboxGateway("test-secret");
    reads = 0;
    await db().bookPrice.updateMany({ data: { amountCents: 99, currency: "USD", active: true } });
  });

  /** Starts a purchase and has the payer complete it with [outcome] at the provider. */
  async function pay(userId: string, bookId: string, outcome: "succeeded" | "failed" | "cancelled" = "succeeded") {
    const { purchase, checkout } = await store().purchase(userId, bookId);
    gateway.settle(checkout.paymentId, outcome);
    return { purchase: await store().confirm(userId, purchase.id), checkout };
  }

  it("lists every book with its price from the database and what you own", async () => {
    const user = await createUser(db());
    await db().bookPrice.update({ where: { bookId: "psalms" }, data: { amountCents: 249 } });

    const books = await store().catalog(user.id);

    expect(books).to.have.length(66);
    expect(books.find(b => b.bookId === "psalms")).to.deep.include({ name: "Psalms", amountCents: 249, currency: "USD", forSale: true, owned: false });
  });

  it("starts a purchase at the server's price and hands back the provider checkout", async () => {
    const user = await createUser(db());

    const { purchase, checkout } = await store().purchase(user.id, "genesis");

    expect(purchase).to.deep.include({ bookId: "genesis", amountCents: 99, currency: "USD", status: "pending", provider: "sandbox" });
    expect(checkout.provider).to.equal("sandbox");
    expect(gateway.status(checkout.paymentId)).to.equal("pending");
  });

  it("returns the purchase already in progress instead of starting another, even when asked at once", async () => {
    const user = await createUser(db());

    const results = await Promise.all(Array.from({ length: 5 }, () => store().purchase(user.id, "exodus")));

    expect(new Set(results.map(r => r.purchase.id)).size).to.equal(1);
    expect(new Set(results.map(r => r.checkout.paymentId)).size).to.equal(1);
    expect(await db().bookPurchase.count({ where: { userId: user.id } })).to.equal(1);
  });

  it("grants ownership only once the provider confirms the payment", async () => {
    const user = await createUser(db());
    const { purchase } = await store().purchase(user.id, "ruth");

    const stillPending = await store().confirm(user.id, purchase.id);
    expect(stillPending.status).to.equal("pending");
    expect((await store().catalog(user.id)).find(b => b.bookId === "ruth")!.owned).to.equal(false);

    const { purchase: done } = await pay(user.id, "jonah");
    expect(done.status).to.equal("completed");
    expect(done.completedAt).to.be.a("string");
    expect((await store().entitlements(user.id)).map(e => e.bookId)).to.deep.equal(["jonah"]);
  });

  it("never charges again for a book you own", async () => {
    const user = await createUser(db());
    await pay(user.id, "john");

    const error = await rejection(store().purchase(user.id, "john"));

    expect([error.status, error.code, error.message]).to.deep.equal([
      409,
      "already_owned",
      "You already own this book. You can download it again without purchasing it.",
    ]);
    expect(await db().bookPurchase.count({ where: { userId: user.id } })).to.equal(1);
  });

  it("releases a failed or cancelled payment so you can try again", async () => {
    const user = await createUser(db());

    const failed = await pay(user.id, "acts", "failed");
    expect(failed.purchase.status).to.equal("failed");
    const cancelled = await pay(user.id, "acts", "cancelled");
    expect(cancelled.purchase.status).to.equal("cancelled");
    const paid = await pay(user.id, "acts");
    expect(paid.purchase.status).to.equal("completed");
    expect(await db().bookPurchase.count({ where: { userId: user.id } })).to.equal(3);
  });

  it("completes a purchase from a signed webhook and ignores repeated callbacks", async () => {
    const user = await createUser(db());
    const { purchase, checkout } = await store().purchase(user.id, "mark");
    const event = gateway.settle(checkout.paymentId, "succeeded");

    expect(await store().handleWebhook("sandbox", event.body, event.headers)).to.deep.equal({ processed: true });
    expect(await store().handleWebhook("sandbox", event.body, event.headers)).to.deep.equal({ processed: false });
    const retry = gateway.event(checkout.paymentId, "succeeded");
    await store().handleWebhook("sandbox", retry.body, retry.headers);

    expect((await store().getPurchase(user.id, purchase.id)).status).to.equal("completed");
    expect(await db().bookEntitlement.count({ where: { userId: user.id } })).to.equal(1);
    expect(await db().paymentEvent.count()).to.equal(2);
  });

  it("rejects a webhook whose signature does not match", async () => {
    const user = await createUser(db());
    const { purchase, checkout } = await store().purchase(user.id, "luke");
    const event = gateway.settle(checkout.paymentId, "succeeded");

    const error = await rejection(store().handleWebhook("sandbox", event.body, { "x-sandbox-signature": "0".repeat(64) }));

    expect([error.status, error.code]).to.deep.equal([400, "invalid_signature"]);
    expect((await store().getPurchase(user.id, purchase.id)).status).to.equal("pending");
  });

  it("keeps purchases private to their buyer", async () => {
    const buyer = await createUser(db());
    const other = await createUser(db());
    const { purchase } = await store().purchase(buyer.id, "titus");

    expect((await rejection(store().getPurchase(other.id, purchase.id))).status).to.equal(404);
    expect((await rejection(store().confirm(other.id, purchase.id))).status).to.equal(404);
  });

  it("refuses books that are not for sale or do not exist", async () => {
    const user = await createUser(db());
    await db().bookPrice.update({ where: { bookId: "jude" }, data: { active: false } });

    expect((await rejection(store().purchase(user.id, "jude"))).code).to.equal("not_for_sale");
    expect((await rejection(store().purchase(user.id, "enoch"))).status).to.equal(404);
  });

  it("says payments are unavailable when no provider is configured, but still lists prices", async () => {
    const user = await createUser(db());

    const error = await rejection(store(false).purchase(user.id, "genesis"));

    expect([error.status, error.code]).to.deep.equal([503, "payments_unavailable"]);
    expect(await store(false).catalog(user.id)).to.have.length(66);
  });

  it("downloads an owned book as often as you like without creating a purchase", async () => {
    const user = await createUser(db());
    expect((await rejection(store().download(user.id, "ruth", "en-asv"))).status).to.equal(403);
    await pay(user.id, "ruth");

    const first = await store().download(user.id, "ruth", "en-asv");
    const again = await store().download(user.id, "ruth", "de-tkw");

    expect(first.book).to.deep.equal({ id: "ruth", name: "Ruth", order: 8, chapters: 4 });
    expect(first.translation.id).to.equal("en-asv");
    expect(first.chapters.map(c => c.chapter)).to.deep.equal([1, 2, 3, 4]);
    expect(first.chapters[0].verses[0]).to.deep.equal({ verse: 1, text: "ruth 1:1" });
    expect(again.book.name).to.equal("Ruth");
    expect(reads).to.equal(8);
    expect(await db().bookPurchase.count({ where: { userId: user.id } })).to.equal(1);
  });

  it("revokes ownership when a payment is refunded", async () => {
    const user = await createUser(db());
    const { checkout } = await pay(user.id, "jonah");

    const refund = gateway.event(checkout.paymentId, "refunded");
    await store().handleWebhook("sandbox", refund.body, refund.headers);

    expect((await store().catalog(user.id)).find(b => b.bookId === "jonah")!.owned).to.equal(false);
    expect((await rejection(store().download(user.id, "jonah", "en-asv"))).status).to.equal(403);
  });

  it("marks a second payment for a book already owned for refund instead of granting twice", async () => {
    const user = await createUser(db());
    await pay(user.id, "amos");
    // A purchase that slipped through before the first completed (e.g. another device).
    const stray = await db().bookPurchase.create({
      data: { userId: user.id, bookId: "amos", amountCents: 99, currency: "USD", provider: "sandbox", providerPaymentId: "sbx_stray", openKey: `${user.id}:amos` },
    });
    gateway.register("sbx_stray");
    gateway.settle("sbx_stray", "succeeded");

    const result = await store().confirm(user.id, stray.id);

    expect(result.status).to.equal("refund_required");
    expect(await db().bookEntitlement.count({ where: { userId: user.id } })).to.equal(1);
  });

  it("knows whose purchase a provider payment belongs to", async () => {
    const buyer = await createUser(db());
    const other = await createUser(db());
    const { checkout } = await store().purchase(buyer.id, "nahum");

    expect(await store().ownsPayment(buyer.id, "sandbox", checkout.paymentId)).to.equal(true);
    expect(await store().ownsPayment(other.id, "sandbox", checkout.paymentId)).to.equal(false);
    expect(await store().ownsPayment(buyer.id, "sandbox", "sbx_unknown")).to.equal(false);
  });

  it("lets an admin change a price without touching purchases already started", async () => {
    const user = await createUser(db());
    const { purchase } = await store().purchase(user.id, "hosea");

    await store().setPrice("hosea", { amountCents: 199, currency: "EUR", active: true });

    expect((await store().catalog(user.id)).find(b => b.bookId === "hosea")).to.deep.include({ amountCents: 199, currency: "EUR" });
    expect((await store().getPurchase(user.id, purchase.id)).amountCents).to.equal(99);
  });
});
