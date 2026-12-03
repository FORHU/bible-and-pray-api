import crypto from "crypto";
import { isDev, PAYMENT_PROVIDER, PAYMENT_WEBHOOK_SECRET } from "../../config";
import logger from "../../utils/logger";
import { PaymentGateway } from "./payment-gateway";
import { SandboxGateway } from "./sandbox.gateway";

let gateway: PaymentGateway | null | undefined;

/**
 * The configured payment provider, or null when payments are unavailable. Only the development
 * sandbox exists so far; real App Store / Google Play verification is still to be built.
 */
export function configuredGateway(): PaymentGateway | null {
  if (gateway !== undefined) return gateway;
  if (PAYMENT_PROVIDER === "sandbox" && isDev) {
    gateway = new SandboxGateway(PAYMENT_WEBHOOK_SECRET || crypto.randomBytes(32).toString("hex"));
  } else {
    if (PAYMENT_PROVIDER) logger.warn(`Payment provider "${PAYMENT_PROVIDER}" is not available here; book purchases are off.`);
    gateway = null;
  }
  return gateway;
}

/** The sandbox, when it is the configured provider. */
export const sandboxGateway = () => {
  const current = configuredGateway();
  return current instanceof SandboxGateway ? current : null;
};
