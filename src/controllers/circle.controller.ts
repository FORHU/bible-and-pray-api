import { Request, Response } from "express";
import Joi from "joi";
import { CircleInviteType } from "@prisma/client";
import {
  CIRCLE_COUNTRY_MAX,
  CIRCLE_DESCRIPTION_MAX,
  CIRCLE_INVITE_MAX_USES,
  CIRCLE_LANGUAGE_MAX,
  CIRCLE_NAME_MAX,
  CIRCLE_PAGE_SIZE_DEFAULT,
  CIRCLE_PAGE_SIZE_MAX,
} from "../models/circle.model";
import { userIdOf } from "../middleware/auth.middleware";
import { CircleService } from "../services/circle.service";
import { positiveIntParam, validate } from "../utils/http.util";

const pageQuery = {
  page: positiveIntParam.default(1),
  pageSize: Joi.number()
    .integer()
    .min(1)
    .max(CIRCLE_PAGE_SIZE_MAX)
    .default(CIRCLE_PAGE_SIZE_DEFAULT),
};

const listQuery = Joi.object(pageQuery);
const discoverQuery = Joi.object({
  ...pageQuery,
  q: Joi.string().trim().max(CIRCLE_NAME_MAX).allow("").default(""),
});
const membersQuery = Joi.object(pageQuery);

const createBody = Joi.object({
  name: Joi.string().trim().min(1).max(CIRCLE_NAME_MAX).required(),
  description: Joi.string()
    .trim()
    .max(CIRCLE_DESCRIPTION_MAX)
    .allow("", null),
  visibility: Joi.string().valid("public", "private").required(),
  language: Joi.string().trim().max(CIRCLE_LANGUAGE_MAX).allow("", null),
  country: Joi.string().trim().max(CIRCLE_COUNTRY_MAX).allow("", null),
});

const updateBody = Joi.object({
  name: Joi.string().trim().min(1).max(CIRCLE_NAME_MAX),
  description: Joi.string()
    .trim()
    .max(CIRCLE_DESCRIPTION_MAX)
    .allow("", null),
  visibility: Joi.string().valid("public", "private"),
  language: Joi.string().trim().max(CIRCLE_LANGUAGE_MAX).allow("", null),
  country: Joi.string().trim().max(CIRCLE_COUNTRY_MAX).allow("", null),
}).min(1);

const inviteBody = Joi.object({
  type: Joi.string().valid("reusable", "single_use").required(),
  expiresAt: Joi.date().iso().greater("now").allow(null),
  maxUses: Joi.number()
    .integer()
    .min(1)
    .max(CIRCLE_INVITE_MAX_USES)
    .allow(null),
  rotate: Joi.boolean().default(false),
}).custom((value, helpers) => {
  if (
    value.type === "single_use" &&
    value.maxUses !== undefined &&
    value.maxUses !== null &&
    value.maxUses !== 1
  ) {
    return helpers.error("any.invalid");
  }
  return value;
}, "single-use invitation limit");

const redeemBody = Joi.object({
  code: Joi.string()
    .trim()
    .length(43)
    .pattern(/^[A-Za-z0-9_-]{43}$/)
    .required(),
});

/** HTTP validation and response mapping for Circle endpoints. */
export function createCircleController(service: CircleService) {
  return {
    async list(req: Request, res: Response) {
      const query = validate(res, listQuery, req.query);
      if (!query) return;
      res.set("Cache-Control", "no-cache").json({
        message: await service.list({
          userId: userIdOf(req),
          page: query.page,
          pageSize: query.pageSize,
        }),
      });
    },

    async create(req: Request, res: Response) {
      const body = validate(res, createBody, req.body ?? {});
      if (!body) return;
      const circle = await service.create({
        ownerId: userIdOf(req),
        ...body,
        visibility: body.visibility as "public" | "private",
      });
      res.status(201).json({ message: circle });
    },

    async discover(req: Request, res: Response) {
      const query = validate(res, discoverQuery, req.query);
      if (!query) return;
      res.set("Cache-Control", "no-cache").json({
        message: await service.discover({
          userId: userIdOf(req),
          q: query.q || undefined,
          page: query.page,
          pageSize: query.pageSize,
        }),
      });
    },

    async detail(req: Request, res: Response) {
      res.set("Cache-Control", "no-cache").json({
        message: await service.detail(req.params.id, userIdOf(req)),
      });
    },

    async joinPublic(req: Request, res: Response) {
      const result = await service.joinPublic(req.params.id, userIdOf(req));
      res.status(result.joined ? 201 : 200).json({ message: result });
    },

    async redeemInvite(req: Request, res: Response) {
      const body = validate(res, redeemBody, req.body ?? {});
      if (!body) return;
      const result = await service.redeemInvite({
        userId: userIdOf(req),
        code: body.code,
      });
      res.status(result.joined ? 201 : 200).json({ message: result });
    },

    async createInvite(req: Request, res: Response) {
      const body = validate(res, inviteBody, req.body ?? {});
      if (!body) return;
      const invite = await service.createInvite({
        circleId: req.params.id,
        userId: userIdOf(req),
        type: body.type as CircleInviteType,
        expiresAt: body.expiresAt ?? null,
        maxUses: body.maxUses ?? null,
        rotate: body.rotate,
      });
      res.status(201).json({ message: invite });
    },

    async revokeInvite(req: Request, res: Response) {
      res.json({
        message: await service.revokeInvite({
          circleId: req.params.id,
          inviteId: req.params.inviteId,
          userId: userIdOf(req),
        }),
      });
    },

    async leave(req: Request, res: Response) {
      res.json({
        message: await service.leave(req.params.id, userIdOf(req)),
      });
    },

    async members(req: Request, res: Response) {
      const query = validate(res, membersQuery, req.query);
      if (!query) return;
      res.set("Cache-Control", "no-cache").json({
        message: await service.members({
          circleId: req.params.id,
          userId: userIdOf(req),
          page: query.page,
          pageSize: query.pageSize,
        }),
      });
    },

    async removeMember(req: Request, res: Response) {
      res.json({
        message: await service.removeMember({
          circleId: req.params.id,
          userId: userIdOf(req),
          targetUserId: req.params.userId,
        }),
      });
    },

    async update(req: Request, res: Response) {
      const body = validate(res, updateBody, req.body ?? {});
      if (!body) return;
      res.json({
        message: await service.update({
          circleId: req.params.id,
          userId: userIdOf(req),
          ...body,
          ...(body.visibility !== undefined
            ? { visibility: body.visibility as "public" | "private" }
            : {}),
        }),
      });
    },
  };
}
