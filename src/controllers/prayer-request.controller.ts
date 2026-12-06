import { Request, Response } from "express";
import Joi from "joi";
import { userIdOf } from "../middleware/auth.middleware";
import { PRAYER_CATEGORY_MAX, PRAYER_PAGE_SIZE_MAX, PRAYER_TEXT_MAX, PRAYER_TITLE_MAX, prayerSorts } from "../models/prayer-request.model";
import { PrayerRequestService } from "../services/prayer-request.service";
import { validate } from "../utils/http.util";

const createBody = Joi.object({
  title: Joi.string().trim().min(1).max(PRAYER_TITLE_MAX).required(),
  category: Joi.string().trim().min(1).max(PRAYER_CATEGORY_MAX).required(),
  kind: Joi.string().valid("text").required(),
  text: Joi.string().trim().min(1).max(PRAYER_TEXT_MAX).required(),
  anonymous: Joi.boolean().strict().required(),
});

const pageQuery = {
  page: Joi.number().integer().min(1).default(1),
  pageSize: Joi.number().integer().min(1).max(PRAYER_PAGE_SIZE_MAX).default(PRAYER_PAGE_SIZE_MAX),
};

const wallQuery = Joi.object({
  q: Joi.string().trim().allow("").max(PRAYER_TEXT_MAX).default(""),
  sort: Joi.string()
    .valid(...prayerSorts)
    .default("newest"),
  saved: Joi.boolean().default(false),
  notPrayedToday: Joi.boolean().default(false),
  category: Joi.string().trim().min(1).max(PRAYER_CATEGORY_MAX),
  minPrayerCount: Joi.number().integer().min(0),
  maxPrayerCount: Joi.number().integer().min(0),
  ...pageQuery,
}).custom((value, helpers) => {
  if (value.minPrayerCount !== undefined && value.maxPrayerCount !== undefined && value.minPrayerCount > value.maxPrayerCount) {
    return helpers.error("any.invalid");
  }
  return value;
}, "prayer-count range");

const mineQuery = Joi.object(pageQuery);

/** HTTP validation and response mapping for R1 Prayer Wall endpoints. */
export function createPrayerRequestController(service: PrayerRequestService) {
  return {
    async create(req: Request, res: Response) {
      const body = validate(res, createBody, req.body ?? {});
      if (!body) return;
      const prayer = await service.create({ ownerId: userIdOf(req), ...body });
      res.status(201).json({ message: prayer });
    },

    async wall(req: Request, res: Response) {
      const query = validate(res, wallQuery, req.query);
      if (!query) return;
      res.set("Cache-Control", "no-cache").json({ message: await service.wall({ ...query, viewerId: userIdOf(req) }) });
    },

    async mine(req: Request, res: Response) {
      const query = validate(res, mineQuery, req.query);
      if (!query) return;
      res.set("Cache-Control", "no-cache").json({ message: await service.mine({ ...query, ownerId: userIdOf(req) }) });
    },

    async history(req: Request, res: Response) {
      const query = validate(res, mineQuery, req.query);
      if (!query) return;
      res.set("Cache-Control", "no-cache").json({ message: await service.history({ ...query, ownerId: userIdOf(req) }) });
    },
  };
}
