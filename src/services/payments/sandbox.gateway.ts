import crypto from "crypto";
import { InvalidWebhookSignature, PaymentGateway, PaymentStatus } from "./payment-gateway";

const SIGNATURE_HEADER = "x-sandbox-signature";

/**
 * A stand-in payment provider for development and tests: no money moves. Payments live in memory
 * (a restart forgets them, and they then read as failed). The payer's decision is simulated with
 * `settle`, which also produces the signed webhook a real provider would send.
 *
 * Never enabled in production (see payments/index.ts).
 */
export class SandboxGateway implements PaymentGateway {
  readonly name = "sandbox";
  private readonly payments = new Map<string, PaymentStatus>();

  constructor(private readonly secret: string) {}

  async createPayment() {
    const paymentId = `sbx_${crypto.randomUUID()}`;
    this.payments.set(paymentId, "pending");
    return { paymentId, clientData: {} };
  }

  async fetchStatus(paymentId: string) {
    return this.payments.get(paymentId) ?? "failed";
  }

  parseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    const given = Buffer.from(String(headers[SIGNATURE_HEADER] ?? ""), "hex");
    const expected = Buffer.from(this.sign(rawBody), "hex");
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new InvalidWebhookSignature();
    const event = JSON.parse(rawBody.toString("utf8")) as { id: string; paymentId: string; status: PaymentStatus };
    return { eventId: event.id, paymentId: event.paymentId, status: event.status };
  }

  /** Whether [paymentId] exists here and where it stands. */
  status(paymentId: string) {
    return this.payments.get(paymentId);
  }

  /** Makes [paymentId] known as pending (tests). */
  register(paymentId: string) {
    this.payments.set(paymentId, "pending");
  }

  /** The payer pays, declines or cancels: records it and returns the signed webhook event. */
  settle(paymentId: string, outcome: PaymentStatus) {
    return this.event(paymentId, outcome);
  }

  /** Records [status] for [paymentId] and returns a new signed event saying so. */
  event(paymentId: string, status: PaymentStatus) {
    if (!this.payments.has(paymentId)) throw new Error("Unknown sandbox payment.");
    this.payments.set(paymentId, status);
    const body = Buffer.from(JSON.stringify({ id: `evt_${crypto.randomUUID()}`, paymentId, status }));
    return { body, headers: { [SIGNATURE_HEADER]: this.sign(body) } };
  }

  private sign(body: Buffer) {
    return crypto.createHmac("sha256", this.secret).update(body).digest("hex");
  }
}
