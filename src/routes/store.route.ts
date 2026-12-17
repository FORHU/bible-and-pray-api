import express, { Request, RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import Joi from "joi";
import { Auth, auth as defaultAuth, userIdOf } from "../middleware/auth.middleware";
import { defaultTranslation } from "../models/bible.model";
import defaultVoices, { OfflineVoiceService } from "../services/offline-voice.service";
import defaultStore, { StoreService } from "../services/store.service";
import { handle, validate } from "../utils/http.util";

const downloadQuery = Joi.object({ version: Joi.string().default(defaultTranslation.id) });

/** Voice manifests per reader: enough to sync every downloaded book a few times an hour, not to scrape. */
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
 * Offline books, mounted at /v1/store: download a book's text, and the list of its readers'
 * voices, for offline use. Free for every signed-in reader; nothing here is bought.
 */
export function createStoreRouter({
  store = defaultStore,
  voices = defaultVoices,
  auth = defaultAuth,
  voicesLimiter = manifestLimiter(),
}: { store?: StoreService; voices?: OfflineVoiceService; auth?: Auth; voicesLimiter?: RequestHandler } = {}) {
  const router = express.Router();
  router.use(auth.requireUser);

  router.get(
    "/books/:bookId/download",
    handle(async (req: Request, res) => {
      const query = validate(res, downloadQuery, req.query);
      if (!query) return;
      const bundle = await store.download(req.params.bookId, query.version);
      res.set("Cache-Control", "private, no-store").json({ message: bundle });
    }),
  );

  // The list of a book's offline voice files. Answers 304 to a matching ETag.
  router.get(
    "/books/:bookId/voices",
    voicesLimiter,
    handle(async (req: Request, res) => {
      const query = validate(res, downloadQuery, req.query);
      if (!query) return;
      const userId = userIdOf(req);
      const manifest = await voices.manifest(req.params.bookId, query.version);
      const etag = `"${manifest.revision}"`;
      res.set({ "Cache-Control": "private, no-cache", ETag: etag });
      if (req.headers["if-none-match"] === etag) return res.status(304).end();
      await voices.logFetch({ userId, version: query.version, bookId: req.params.bookId, items: manifest.items.length });
      res.json({ message: manifest });
    }),
  );

  return router;
}
