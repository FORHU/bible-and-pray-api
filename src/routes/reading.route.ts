import express, { Request } from "express";
import Joi from "joi";
import { Auth, auth as defaultAuth, userIdOf } from "../middleware/auth.middleware";
import defaultService, { ReadingService } from "../services/reading.service";
import { handle, positiveIntParam, validate } from "../utils/http.util";

const chapterParams = Joi.object({ version: Joi.string().required(), book: Joi.string().required(), chapter: positiveIntParam });

/**
 * The signed-in reader's chapters marked as read, mounted at /v1:
 * - GET    /bible/:version/reading
 * - PUT    /bible/:version/books/:book/chapters/:chapter/read   (idempotent)
 * - DELETE /bible/:version/books/:book/chapters/:chapter/read
 */
export function createReadingRouter({ service = defaultService, auth = defaultAuth }: { service?: ReadingService; auth?: Auth } = {}) {
  const router = express.Router();

  router.get(
    "/bible/:version/reading",
    auth.requireUser,
    handle(async (req: Request, res) => {
      res.set("Cache-Control", "no-cache").json({ message: await service.progress(userIdOf(req), req.params.version) });
    }),
  );

  router.put(
    "/bible/:version/books/:book/chapters/:chapter/read",
    auth.requireUser,
    handle(async (req: Request, res) => {
      const params = validate(res, chapterParams, req.params);
      if (!params) return;
      res.json({ message: await service.mark(userIdOf(req), params) });
    }),
  );

  router.delete(
    "/bible/:version/books/:book/chapters/:chapter/read",
    auth.requireUser,
    handle(async (req: Request, res) => {
      const params = validate(res, chapterParams, req.params);
      if (!params) return;
      res.json({ message: await service.unmark(userIdOf(req), params) });
    }),
  );

  return router;
}
