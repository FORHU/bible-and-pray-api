import express, { Request } from "express";
import Joi from "joi";
import { Auth, auth as defaultAuth, userIdOf } from "../middleware/auth.middleware";
import defaultModeration, { ModerationService } from "../services/moderation.service";
import defaultStore, { StoreService } from "../services/store.service";
import { handle, uuidParam, validate } from "../utils/http.util";

const idParams = Joi.object({ id: uuidParam });
const queueQuery = Joi.object({ scope: Joi.string().valid("review", "reported").default("review") });
const decisionBody = Joi.object({
  action: Joi.string().valid("review", "approve", "remove").required(),
  note: Joi.string().allow("", null).max(500),
});
const priceBody = Joi.object({
  amountCents: Joi.number().integer().min(0).max(1_000_000).required(),
  currency: Joi.string().pattern(/^[A-Z]{3}$/).required(),
  active: Joi.boolean().default(true),
});

/**
 * Staff endpoints, mounted at /v1/admin. Moderators and admins review reported voice-overs; only
 * admins set prices. Every route needs a signed-in user holding the role.
 */
export function createAdminRouter({
  moderation = defaultModeration,
  store = defaultStore,
  auth = defaultAuth,
}: { moderation?: ModerationService; store?: StoreService; auth?: Auth } = {}) {
  const router = express.Router();
  router.use(auth.requireUser);
  const staff = auth.requireRole("admin", "moderator");

  router.get(
    "/voice-overs",
    staff,
    handle(async (req: Request, res) => {
      const query = validate(res, queueQuery, req.query);
      if (query) res.json({ message: await moderation.queue({ scope: query.scope }) });
    }),
  );

  router.get(
    "/voice-overs/:id",
    staff,
    handle(async (req: Request, res) => {
      const params = validate(res, idParams, req.params);
      if (params) res.json({ message: await moderation.detail(params.id) });
    }),
  );

  router.post(
    "/voice-overs/:id/decision",
    staff,
    handle(async (req: Request, res) => {
      const params = validate(res, idParams, req.params);
      const body = params && validate(res, decisionBody, req.body ?? {});
      if (!params || !body) return;
      res.json({ message: await moderation.decide({ id: params.id, actorId: userIdOf(req), action: body.action, note: body.note }) });
    }),
  );

  router.put(
    "/store/books/:bookId/price",
    auth.requireRole("admin"),
    handle(async (req: Request, res) => {
      const body = validate(res, priceBody, req.body ?? {});
      if (body) res.json({ message: await store.setPrice(req.params.bookId, body) });
    }),
  );

  return router;
}
