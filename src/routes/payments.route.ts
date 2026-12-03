import express, { Request } from "express";
import { Auth, auth as defaultAuth, userIdOf } from "../middleware/auth.middleware";
import { RawBodyRequest } from "../middleware/body.middleware";
import { sandboxGateway } from "../services/payments";
import { SandboxGateway } from "../services/payments/sandbox.gateway";
import defaultStore, { StoreService } from "../services/store.service";
import { handle } from "../utils/http.util";

const outcomes = ["succeeded", "failed", "cancelled"] as const;
type Outcome = (typeof outcomes)[number];

/**
 * Payment provider traffic, mounted at /v1/payments.
 * - POST /webhooks/:provider: provider notifications, authenticated by the gateway's signature.
 * - POST /sandbox/payments/:paymentId/:outcome: development only. Stands in for the provider's
 *   payment screen: the payer pays, declines or cancels, and the sandbox sends its webhook.
 */
export function createPaymentsRouter({
  store = defaultStore,
  auth = defaultAuth,
  sandbox = sandboxGateway,
}: { store?: StoreService; auth?: Auth; sandbox?: () => SandboxGateway | null } = {}) {
  const router = express.Router();

  router.post(
    "/webhooks/:provider",
    express.raw({ type: () => true, limit: "256kb" }),
    handle(async (req: RawBodyRequest, res) => {
      // JSON bodies were already parsed by jsonBody, which kept their exact bytes.
      const raw = req.rawBody ?? (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
      res.json({ message: await store.handleWebhook(req.params.provider, raw, req.headers) });
    }),
  );

  router.post(
    "/sandbox/payments/:paymentId/:outcome",
    auth.requireUser,
    handle(async (req: Request, res) => {
      const gateway = sandbox();
      const { paymentId, outcome } = req.params;
      if (!gateway) return res.status(404).json({ message: "Not found." });
      if (!outcomes.includes(outcome as Outcome)) return res.status(400).json({ message: "Outcome must be succeeded, failed or cancelled." });
      if (!gateway.status(paymentId) || !(await store.ownsPayment(userIdOf(req), gateway.name, paymentId))) {
        return res.status(404).json({ message: "Payment not found." });
      }
      const event = gateway.settle(paymentId, outcome as Outcome);
      await store.handleWebhook(gateway.name, event.body, event.headers);
      res.json({ message: { status: outcome } });
    }),
  );

  return router;
}
