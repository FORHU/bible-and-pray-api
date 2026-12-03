/** What a payment provider says about one payment. */
export type PaymentStatus = "pending" | "succeeded" | "failed" | "cancelled" | "refunded";

/** A provider event, already authenticated by the gateway. */
export type PaymentEventData = { eventId: string; paymentId: string; status: PaymentStatus };

/**
 * A payment provider. Ownership is only ever granted from what a gateway reports server-side
 * (`fetchStatus` or an authenticated webhook), never from the app saying it paid.
 *
 * App Store / Google Play in-app purchase fits the same shape: `createPayment` returns the product
 * id to buy, the app sends the store's receipt or purchase token as `proof`, and `fetchStatus`
 * verifies it with Apple's or Google's server API. Their server notifications arrive at the
 * webhook.
 */
export interface PaymentGateway {
  readonly name: string;

  /** Opens a payment for the amount the server decided. `clientData` goes to the app. */
  createPayment(input: { purchaseId: string; amountCents: number; currency: string; description: string }): Promise<{
    paymentId: string;
    clientData: Record<string, unknown>;
  }>;

  /** Asks the provider, server to server, where the payment stands. */
  fetchStatus(paymentId: string, proof?: string): Promise<PaymentStatus>;

  /** Authenticates and parses a webhook. Throws `InvalidWebhookSignature` when it is not genuine. */
  parseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): PaymentEventData;
}

export class InvalidWebhookSignature extends Error {}
