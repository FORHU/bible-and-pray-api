import express, { Request, RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import Joi from "joi";
import { Auth, auth as defaultAuth, userIdOf } from "../middleware/auth.middleware";
import { defaultTranslation } from "../models/bible.model";
import defaultVoices, { OfflineVoiceService } from "../services/offline-voice.service";
import defaultStore, { StoreService } from "../services/store.service";
import { handle, uuidParam, validate } from "../utils/http.util";

const idParams = Joi.object({ id: uuidParam });
const confirmBody = Joi.object({ proof: Joi.string().max(20_000) });
const downloadQuery = Joi.object({ version: Joi.string().default(defaultTranslation.id) });

/** Voice manifests per reader: enough to sync every owned book a few times an hour, not to scrape. */
export const manifestLimiter = ({ max = 120, windowMs = 60 * 60 * 1000 } = {}): RequestHandler =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: req => `voices:${userIdOf(req as Request)}`,
    message: { message: "Too many voice downloads. Please try again later.", code: "rate_limited" },
  });

/**
 * Paid offline books, mounted at /v1/store. Buying (purchases) and downloading are separate
 * routes: a download never starts a payment. Every route acts for the signed-in user only.
 */
export function createStoreRouter({
  store = defaultStore,
  voices = defaultVoices,
  auth = defaultAuth,
  voicesLimiter = manifestLimiter(),
}: { store?: StoreService; voices?: OfflineVoiceService; auth?: Auth; voicesLimiter?: RequestHandler } = {}) {
  const router = express.Router();
  router.use(auth.requireUser);

  router.get("/books", handle(async (req: Request, res) => res.json({ message: await store.catalog(userIdOf(req)) })));

  router.get("/entitlements", handle(async (req: Request, res) => res.json({ message: await store.entitlements(userIdOf(req)) })));

  router.post(
    "/books/:bookId/purchases",
    handle(async (req: Request, res) => {
      res.status(201).json({ message: await store.purchase(userIdOf(req), req.params.bookId) });
    }),
  );

  router.get(
    "/purchases/:id",
    handle(async (req: Request, res) => {
      const params = validate(res, idParams, req.params);
      if (params) res.json({ message: await store.getPurchase(userIdOf(req), params.id) });
    }),
  );

  router.post(
    "/purchases/:id/confirm",
    handle(async (req: Request, res) => {
      const params = validate(res, idParams, req.params);
      const body = params && validate(res, confirmBody, req.body ?? {});
      if (!params || !body) return;
      res.json({ message: await store.confirm(userIdOf(req), params.id, body.proof) });
    }),
  );

  router.get(
    "/books/:bookId/download",
    handle(async (req: Request, res) => {
      const query = validate(res, downloadQuery, req.query);
      if (!query) return;
      const bundle = await store.download(userIdOf(req), req.params.bookId, query.version);
      res.set("Cache-Control", "private, no-store").json({ message: bundle });
    }),
  );

  // The list of a book's offline voice files, for its owner. Answers 304 to a matching ETag.
  router.get(
    "/books/:bookId/voices",
    voicesLimiter,
    handle(async (req: Request, res) => {
      const query = validate(res, downloadQuery, req.query);
      if (!query) return;
      const userId = userIdOf(req);
      const manifest = await voices.manifest(userId, req.params.bookId, query.version);
      const etag = `"${manifest.revision}"`;
      res.set({ "Cache-Control": "private, no-cache", ETag: etag });
      if (req.headers["if-none-match"] === etag) return res.status(304).end();
      await voices.logFetch({ userId, version: query.version, bookId: req.params.bookId, items: manifest.items.length });
      res.json({ message: manifest });
    }),
  );

  return router;
}
