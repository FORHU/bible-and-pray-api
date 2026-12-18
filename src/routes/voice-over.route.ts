import express, { NextFunction, Request, Response } from "express";
import Joi from "joi";
import { VOICE_OVER_MAX_BYTES } from "../config";
import { Auth, auth as defaultAuth, userIdOf } from "../middleware/auth.middleware";
import { findTranslation } from "../models/bible.model";
import { REPORT_DESCRIPTION_MAX, reportReasons, VoiceOverErrors } from "../models/voice-over.model";
import defaultService, { VoiceOverService } from "../services/voice-over.service";
import { handle, positiveIntParam, sendError, uuidParam, validate } from "../utils/http.util";

const chapterParams = Joi.object({ version: Joi.string().required(), book: Joi.string().required(), chapter: positiveIntParam });
const verseParams = chapterParams.keys({ verse: positiveIntParam });
const idParams = Joi.object({ id: uuidParam });
const agreementBody = Joi.object({ version: Joi.string().max(100).required() });
const audioQuery = Joi.object({ variant: Joi.string().valid("original", "offline").default("original") });
const reportBody = Joi.object({
  reason: Joi.string()
    .valid(...reportReasons)
    .required(),
  description: Joi.string().allow("", null).max(REPORT_DESCRIPTION_MAX),
});

/**
 * Community voice-overs, mounted at /v1:
 * - GET  /bible/:version/progress
 * - GET  /bible/:version/books/:book/chapters/:chapter/voice-overs   (token optional)
 * - POST /bible/:version/books/:book/chapters/:chapter/verses/:verse/voice-over   (audio body)
 * - GET  /voice-overs/mine
 * - GET    /voice-overs/agreement   (the recording agreement, and whether you accepted it)
 * - POST   /voice-overs/agreement   ({ version }: accept it)
 * - DELETE /voice-overs/agreement   (withdraw it)
 * - GET  /voice-overs/:id/audio   (?variant=offline: the compressed copy for offline download)
 * - POST /voice-overs/:id/reports
 */
export function createVoiceOverRouter({
  service = defaultService,
  auth = defaultAuth,
  maxBytes = VOICE_OVER_MAX_BYTES,
}: { service?: VoiceOverService; auth?: Auth; maxBytes?: number } = {}) {
  const router = express.Router();
  const audioBody = express.raw({ type: ["audio/*", "application/octet-stream"], limit: maxBytes });
  const uploadPath = "/bible/:version/books/:book/chapters/:chapter/verses/:verse/voice-over";

  router.post(`${uploadPath}/prepare`, auth.requireUser, handle(async (req: Request, res) => {
    const ref = validate(res, verseParams, req.params);
    if (!ref) return;
    const plan = await service.prepare({ ...ref, userId: userIdOf(req) });
    res.set("Cache-Control", "no-store").json({ message: plan });
  }));

  router.post(`${uploadPath}/complete`, auth.requireUser, handle(async (req: Request, res) => {
    const ref = validate(res, verseParams, req.params);
    const body = ref && validate(res, Joi.object({ uploadId: uuidParam }).required(), req.body);
    if (!body) return;
    const recording = await service.complete({ ...ref, userId: userIdOf(req) }, body.uploadId);
    res.status(201).json({ message: recording });
  }));

  router.get(
    "/bible/:version/progress",
    handle(async (req: Request, res) => {
      if (!findTranslation(req.params.version)) return res.status(404).json({ message: "Version not found." });
      res.set("Cache-Control", "no-cache").json({ message: await service.progress(req.params.version) });
    }),
  );

  router.get(
    "/bible/:version/books/:book/chapters/:chapter/voice-overs",
    auth.optionalUser,
    handle(async (req: Request, res) => {
      const params = validate(res, chapterParams, req.params);
      if (!params) return;
      const viewerId = req.user ? userIdOf(req) : undefined;
      res.set("Cache-Control", "no-cache").json({ message: await service.listChapter({ ...params, viewerId }) });
    }),
  );

  router.post(
    uploadPath,
    auth.requireUser,
    audioBody,
    handle(async (req: Request, res) => {
      const params = validate(res, verseParams, req.params);
      if (!params) return;
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw VoiceOverErrors.invalidAudio("Send the recording as audio (WAV or M4A).");
      }
      const created = await service.submit({ ...params, userId: userIdOf(req), audio: req.body });
      res.status(201).json({ message: created });
    }),
  );

  router.get(
    "/voice-overs/mine",
    auth.requireUser,
    handle(async (req: Request, res) => {
      res.json({ message: await service.mine(userIdOf(req)) });
    }),
  );

  router.get(
    "/voice-overs/agreement",
    auth.requireUser,
    handle(async (req: Request, res) => {
      res.set("Cache-Control", "no-store").json({ message: await service.agreement(userIdOf(req)) });
    }),
  );

  router.post(
    "/voice-overs/agreement",
    auth.requireUser,
    handle(async (req: Request, res) => {
      const body = validate(res, agreementBody, req.body ?? {});
      if (!body) return;
      res.set("Cache-Control", "no-store").json({ message: await service.acceptAgreement(userIdOf(req), body.version) });
    }),
  );

  router.delete(
    "/voice-overs/agreement",
    auth.requireUser,
    handle(async (req: Request, res) => {
      res.set("Cache-Control", "no-store").json({ message: await service.withdrawAgreement(userIdOf(req)) });
    }),
  );

  router.get(
    "/voice-overs/:id/audio",
    handle(async (req: Request, res) => {
      const params = validate(res, idParams, req.params);
      const query = params && validate(res, audioQuery, req.query);
      if (!params || !query) return;
      const file = await service.audio(params.id, query.variant);
      if (!file) return res.status(404).json({ message: "Voice-over not found." });
      if ("signedUrl" in file) {
        const url = await file.signedUrl(req.method === "HEAD");
        return res.set({ "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "cross-origin" }).redirect(307, url);
      }
      res.set({
        "Content-Type": file.mimeType,
        // Recordings never change: a new one gets a new id.
        "Cache-Control": "public, max-age=31536000, immutable",
        // Lets the web app (another origin) play it despite helmet's same-origin default.
        "Cross-Origin-Resource-Policy": "cross-origin",
      });
      res.sendFile(file.path, error => {
        if (error && !res.headersSent) res.status(404).json({ message: "Voice-over not found." });
      });
    }),
  );

  router.post(
    "/voice-overs/:id/reports",
    auth.requireUser,
    handle(async (req: Request, res) => {
      const params = validate(res, idParams, req.params);
      const body = params && validate(res, reportBody, req.body ?? {});
      if (!params || !body) return;
      const result = await service.report({ voiceOverId: params.id, reporterId: userIdOf(req), reason: body.reason, description: body.description });
      res.status(201).json({ message: result });
    }),
  );

  // Uploads over the size limit stop in the body parser, before any handler.
  router.use((error: { type?: string }, _req: Request, res: Response, next: NextFunction) => {
    if (error?.type === "entity.too.large") return sendError(res, VoiceOverErrors.audioTooLarge());
    next(error);
  });

  return router;
}
