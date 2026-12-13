/// <reference lib="es2022.intl" />
import { Request, Response } from "express";
import Joi from "joi";
import {
  CIRCLE_PRAYER_PAGE_SIZE_DEFAULT,
  CIRCLE_PRAYER_PAGE_SIZE_MAX,
  CIRCLE_PRAYER_TITLE_MAX,
} from "../models/circle-prayer.model";
import { userIdOf } from "../middleware/auth.middleware";
import { CirclePrayerService } from "../services/circle-prayer.service";
import { positiveIntParam, validate } from "../utils/http.util";

const listQuery = Joi.object({
  page: positiveIntParam.default(1),
  pageSize: Joi.number()
    .integer()
    .min(1)
    .max(CIRCLE_PRAYER_PAGE_SIZE_MAX)
    .default(CIRCLE_PRAYER_PAGE_SIZE_DEFAULT),
});

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const createBody = Joi.object({
  title: Joi.string().trim().min(1).required().custom((title: string, helpers) => {
    const segments = graphemes.segment(title)[Symbol.iterator]();
    for (let count = 1; !segments.next().done; count++) {
      if (count > CIRCLE_PRAYER_TITLE_MAX) {
        return helpers.error("string.max", { limit: CIRCLE_PRAYER_TITLE_MAX });
      }
    }
    return title;
  }),
});

/** HTTP validation and response mapping for a Circle's own prayer board. */
export function createCirclePrayerController(service: CirclePrayerService) {
  return {
    async list(req: Request, res: Response) {
      const query = validate(res, listQuery, req.query);
      if (!query) return;
      res.set("Cache-Control", "no-cache").json({
        message: await service.list({
          circleId: req.params.id,
          userId: userIdOf(req),
          page: query.page,
          pageSize: query.pageSize,
        }),
      });
    },

    async create(req: Request, res: Response) {
      const body = validate(res, createBody, req.body ?? {});
      if (!body) return;
      const request = await service.create({
        circleId: req.params.id,
        userId: userIdOf(req),
        title: body.title,
      });
      res.status(201).json({ message: request });
    },

    async prayFor(req: Request, res: Response) {
      res.json({
        message: await service.prayFor({
          circleId: req.params.id,
          userId: userIdOf(req),
          requestId: req.params.requestId,
        }),
      });
    },

    async answer(req: Request, res: Response) {
      res.json({
        message: await service.answer({
          circleId: req.params.id,
          userId: userIdOf(req),
          requestId: req.params.requestId,
        }),
      });
    },

    async toggleSaved(req: Request, res: Response) {
      res.json({
        message: await service.toggleSaved({
          circleId: req.params.id,
          userId: userIdOf(req),
          requestId: req.params.requestId,
        }),
      });
    },
  };
}
