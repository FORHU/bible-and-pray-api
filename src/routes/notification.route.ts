import express, { Request } from "express";
import Joi from "joi";
import { Auth, auth as defaultAuth, userIdOf } from "../middleware/auth.middleware";
import { TIME_OF_DAY } from "../models/notification.model";
import defaultService, { NotificationService } from "../services/notification.service";
import { handle, validate } from "../utils/http.util";

// FCM tokens are long opaque strings; 4096 is far above any real one.
const token = Joi.string().trim().min(1).max(4096);
const timeZone = Joi.string().trim().min(1).max(64);

const deviceBody = Joi.object({
  token: token.required(),
  platform: Joi.string().valid("android", "ios").required(),
  locale: Joi.string().trim().max(16),
  appVersion: Joi.string().trim().max(32),
  timeZone,
});

const settingsBody = Joi.object({
  timeZone,
  morningEnabled: Joi.boolean(),
  morningTime: Joi.string().pattern(TIME_OF_DAY),
  eveningEnabled: Joi.boolean(),
  eveningTime: Joi.string().pattern(TIME_OF_DAY),
  prayerEnabled: Joi.boolean(),
  reminderPrompted: Joi.boolean().valid(true),
}).min(1);

/**
 * Push notifications for the signed-in account, mounted at /v1/notifications:
 * - POST   /devices           register or refresh this phone's FCM token (and its time zone)
 * - DELETE /devices/:token    forget this phone, on sign-out
 * - GET    /settings          reminder and prayer notification choices
 * - PUT    /settings          change some of them
 *
 * The notification text follows each phone's app language (en, es, ja, ko, tl), else English.
 */
export function createNotificationRouter({ service = defaultService, auth = defaultAuth }: { service?: NotificationService; auth?: Auth } = {}) {
  const router = express.Router();

  router.post(
    "/devices",
    auth.requireUser,
    handle(async (req: Request, res) => {
      const body = validate(res, deviceBody, req.body);
      if (!body) return;
      res.json({ message: await service.registerDevice(userIdOf(req), body) });
    }),
  );

  router.delete(
    "/devices/:token",
    auth.requireUser,
    handle(async (req: Request, res) => {
      const params = validate(res, Joi.object({ token: token.required() }), req.params);
      if (!params) return;
      res.json({ message: await service.removeDevice(userIdOf(req), params.token) });
    }),
  );

  router.get(
    "/settings",
    auth.requireUser,
    handle(async (req: Request, res) => {
      res.set("Cache-Control", "no-cache").json({ message: await service.settings(userIdOf(req)) });
    }),
  );

  router.put(
    "/settings",
    auth.requireUser,
    handle(async (req: Request, res) => {
      const body = validate(res, settingsBody, req.body);
      if (!body) return;
      res.json({ message: await service.updateSettings(userIdOf(req), body) });
    }),
  );

  return router;
}
