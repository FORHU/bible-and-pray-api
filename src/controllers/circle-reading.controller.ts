import { Request, Response } from "express";
import Joi from "joi";
import { userIdOf } from "../middleware/auth.middleware";
import { CircleReadingService } from "../services/circle-reading.service";
import { positiveIntParam, validate } from "../utils/http.util";

const setBody = Joi.object({
  version: Joi.string().trim().min(1).required(),
  bookId: Joi.string().trim().min(1).required(),
  chapter: positiveIntParam,
});

/** HTTP validation and response mapping for a Circle's own shared reading selection. */
export function createCircleReadingController(service: CircleReadingService) {
  return {
    async current(req: Request, res: Response) {
      res.set("Cache-Control", "no-cache").json({
        message: await service.current({ circleId: req.params.id, userId: userIdOf(req) }),
      });
    },

    async set(req: Request, res: Response) {
      const body = validate(res, setBody, req.body ?? {});
      if (!body) return;
      const selection = await service.set({
        circleId: req.params.id,
        userId: userIdOf(req),
        version: body.version,
        bookId: body.bookId,
        chapter: body.chapter,
      });
      res.status(201).json({ message: selection });
    },
  };
}
