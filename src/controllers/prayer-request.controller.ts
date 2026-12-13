import { Request, Response } from "express";
import Joi from "joi";
import { userIdOf } from "../middleware/auth.middleware";
import {
  PRAYER_CATEGORY_MAX,
  PRAYER_PAGE_SIZE_MAX,
  PRAYER_TEXT_MAX,
  PRAYER_TITLE_MAX,
  prayerSorts,
} from "../models/prayer-request.model";
import { PrayerRequestService } from "../services/prayer-request.service";
import { uuidParam, validate } from "../utils/http.util";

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
  if (
    value.minPrayerCount !== undefined &&
    value.maxPrayerCount !== undefined &&
    value.minPrayerCount > value.maxPrayerCount
  ) {
    return helpers.error("any.invalid");
  }
  return value;
}, "prayer-count range");

const historyQuery = Joi.object(pageQuery);
const mineQuery = Joi.object({ ...pageQuery, activeOnly: Joi.boolean() });
const responseQuery = Joi.object({ ...pageQuery, roundId: uuidParam });

/** The header a voice upload may carry its optional written text in, percent-encoded (UTF-8-safe,
 * the same contract as JavaScript's/Dart's `encodeURIComponent`/`Uri.encodeComponent`) since a raw
 * header value cannot carry arbitrary Unicode or the newlines a multi-line prayer might contain. */
export const PRAYER_TEXT_HEADER = "x-prayer-text";

/** Decodes the optional [PRAYER_TEXT_HEADER], or answers 400 and returns `undefined` to tell the
 * caller to stop. Absent or whitespace-only decodes to `null` (meaningfully "no text"), never "".
 * Never echoes the header's own content back in a response or a log: the messages below are fixed. */
function decodedPrayerText(res: Response, header: string | undefined): string | null | undefined {
  if (header === undefined) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(header);
  } catch {
    res.status(400).json({ message: "The prayer text header is not validly encoded.", code: "invalid_request" });
    return undefined;
  }
  const trimmed = decoded.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > PRAYER_TEXT_MAX) {
    res.status(400).json({
      message: `Written text must be ${PRAYER_TEXT_MAX} characters or fewer.`,
      code: "invalid_request",
    });
    return undefined;
  }
  return trimmed;
}

/** HTTP validation and response mapping for R1 Prayer Wall endpoints. */
export function createPrayerRequestController(service: PrayerRequestService) {
  return {
    async create(req: Request, res: Response) {
      const body = validate(res, createBody, req.body ?? {});
      if (!body) return;
      const prayer = await service.create({ ownerId: userIdOf(req), ...body });
      res.status(201).json({ message: prayer });
    },

    async createVoice(req: Request, res: Response) {
      const fields = validate(
        res,
        Joi.object({
          title: createBody.extract("title"),
          category: createBody.extract("category"),
          anonymous: Joi.boolean().required(),
        }),
        req.query,
      );
      if (!fields) return;
      const text = decodedPrayerText(res, req.header(PRAYER_TEXT_HEADER));
      if (text === undefined) return;
      res
        .status(201)
        .json({ message: await service.createVoice({ ownerId: userIdOf(req), ...fields, text }, req.body) });
    },
    async reply(req: Request, res: Response) {
      const round = validate(res, uuidParam, req.query.roundId);
      if (round) res.status(201).json({ message: await service.reply(req.params.id, round, userIdOf(req), req.body) });
    },
    async responses(req: Request, res: Response) {
      const query = validate(res, responseQuery, req.query);
      if (!query) return;
      res.set("Cache-Control", "no-cache").json({
        message: await service.responses({ ...query, requestId: req.params.id, viewerId: userIdOf(req) }),
      });
    },
    async saved(req: Request, res: Response) {
      res.json({ message: await service.save(req.params.id, userIdOf(req), req.method === "PUT") });
    },
    async answered(req: Request, res: Response) {
      res.json({ message: await service.answered(req.params.id, userIdOf(req)) });
    },
    async cancel(req: Request, res: Response) {
      res.json({ message: await service.cancel(req.params.id, userIdOf(req)) });
    },
    async reopen(req: Request, res: Response) {
      if (Object.keys(req.body ?? {}).length) {
        res.status(400).json({ message: "Send an empty body to start a new round." });
        return;
      }
      res.status(201).json({ message: await service.reopen(req.params.id, userIdOf(req)) });
    },
    async audio(req: Request, res: Response) {
      const { bytes, mime, deadline } = await service.audio(
        req.params.id,
        userIdOf(req),
        req.path.startsWith("/recordings/"),
      );
      res.set({ "Cache-Control": "private, no-store", "Accept-Ranges": "bytes" }).type(mime);
      const timer = setTimeout(() => res.destroy(), Math.max(0, deadline.getTime() - Date.now()));
      res.once("close", () => clearTimeout(timer));
      const range = req.range(bytes.length);
      if (range === undefined) {
        res.send(bytes);
        return;
      }
      if (typeof range === "number" || range.type !== "bytes" || range.length !== 1) {
        res.set("Content-Range", `bytes */${bytes.length}`).status(416).end();
        return;
      }
      const { start, end } = range[0];
      res
        .set("Content-Range", `bytes ${start}-${end}/${bytes.length}`)
        .status(206)
        .send(bytes.subarray(start, end + 1));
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
      const query = validate(res, historyQuery, req.query);
      if (!query) return;
      res
        .set("Cache-Control", "no-cache")
        .json({ message: await service.history({ ...query, ownerId: userIdOf(req) }) });
    },
  };
}
