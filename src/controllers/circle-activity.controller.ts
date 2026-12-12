import { Request, Response } from "express";
import Joi from "joi";
import {
  CIRCLE_ACTIVITY_PAGE_SIZE_DEFAULT,
  CIRCLE_ACTIVITY_PAGE_SIZE_MAX,
} from "../models/circle-activity.model";
import { userIdOf } from "../middleware/auth.middleware";
import { CircleActivityService } from "../services/circle-activity.service";
import { positiveIntParam, validate } from "../utils/http.util";

const listQuery = Joi.object({
  page: positiveIntParam.default(1),
  pageSize: Joi.number()
    .integer()
    .min(1)
    .max(CIRCLE_ACTIVITY_PAGE_SIZE_MAX)
    .default(CIRCLE_ACTIVITY_PAGE_SIZE_DEFAULT),
});

/** HTTP validation and response mapping for a Circle's own activity feed. */
export function createCircleActivityController(service: CircleActivityService) {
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
  };
}
