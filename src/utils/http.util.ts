import { Response } from "express";
import Joi from "joi";
import { ScriptureError } from "../models/bible.model";
import { CircleError } from "../models/circle.model";
import { CirclePrayerError } from "../models/circle-prayer.model";
import { CircleReadingError } from "../models/circle-reading.model";
import { NotificationError } from "../models/notification.model";
import { PrayerRequestError } from "../models/prayer-request.model";
import { StoreError } from "../models/store.model";
import { VoiceOverError } from "../models/voice-over.model";
import logger from "./logger";

/** Sends a broken business rule as `{message, code}` with its status; anything else as a 500. */
export function sendError(res: Response, error: unknown) {
  if (
    error instanceof VoiceOverError ||
    error instanceof StoreError ||
    error instanceof PrayerRequestError ||
    error instanceof CircleError ||
    error instanceof CirclePrayerError ||
    error instanceof CircleReadingError ||
    error instanceof NotificationError
  ) {
    return res.status(error.status).json({ message: error.message, code: error.code });
  }
  if (error instanceof ScriptureError) return res.status(error.status).json({ message: error.message });
  logger.error("Unhandled error", { error: error instanceof Error ? error.stack : String(error) });
  return res.status(500).json({ message: "Something went wrong. Please try again." });
}

/** Wraps an async handler so its errors reach `sendError`. */
export const handle =
  <R>(fn: (req: R, res: Response) => Promise<unknown>) =>
  (req: R, res: Response) => {
    fn(req, res).catch(error => sendError(res, error));
  };

export const uuidParam = Joi.string().guid({ version: ["uuidv4", "uuidv5", "uuidv1"] }).required();
export const positiveIntParam = Joi.number().integer().min(1).max(100000).required();

/** Validates [value] with [schema], dropping unknown keys. Returns null after answering 400. */
export function validate<T>(res: Response, schema: Joi.Schema<T>, value: unknown): T | null {
  const result = schema.validate(value, { stripUnknown: true, convert: true });
  if (result.error) {
    res.status(400).json({ message: result.error.message, code: "invalid_request" });
    return null;
  }
  return result.value;
}
