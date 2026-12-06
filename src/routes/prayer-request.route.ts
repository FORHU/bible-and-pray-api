import express from "express";
import { createPrayerRequestController } from "../controllers/prayer-request.controller";
import { Auth, auth as defaultAuth } from "../middleware/auth.middleware";
import defaultService, { PrayerRequestService } from "../services/prayer-request.service";
import { handle } from "../utils/http.util";

/**
 * Text Prayer Wall requests, mounted at /v1/prayers:
 * - POST /requests
 * - GET  /wall
 * - GET  /mine
 * - GET  /history
 */
export function createPrayerRequestRouter({
  service = defaultService,
  auth = defaultAuth,
}: { service?: PrayerRequestService; auth?: Auth } = {}) {
  const router = express.Router();
  const controller = createPrayerRequestController(service);

  /**
   * @openapi
   * /v1/prayers/requests:
   *   post:
   *     tags: [Prayers]
   *     summary: Create a durable text prayer thread with its first 24-hour round
   *     security: [{ bearerAuth: [] }]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/CreatePrayerRequest'
   *     responses:
   *       201:
   *         description: Created prayer request.
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/PrayerRequestEnvelope' }
   *       400: { description: Invalid input. }
   *       401: { description: Authentication required. }
   *       409:
   *         description: The caller already has three active requests.
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/PrayerRequestLimitError' }
   */
  router.post(
    "/requests",
    auth.requireUser,
    handle(controller.create),
  );

  /**
   * @openapi
   * /v1/prayers/wall:
   *   get:
   *     tags: [Prayers]
   *     summary: List live Prayer Wall requests
   *     security: [{ bearerAuth: [] }]
   *     parameters:
   *       - { in: query, name: q, schema: { type: string } }
   *       - { in: query, name: sort, schema: { type: string, enum: [newest, endingSoon], default: newest } }
   *       - { in: query, name: saved, description: "R1 has no saved requests; true returns no items.", schema: { type: boolean } }
   *       - { in: query, name: notPrayedToday, description: "R1 has no voice prayers, so every active item matches.", schema: { type: boolean } }
   *       - { in: query, name: category, schema: { type: string, minLength: 1, maxLength: 60 } }
   *       - { in: query, name: minPrayerCount, description: "R1 prayer counts are always zero; values above zero return no items.", schema: { type: integer, minimum: 0 } }
   *       - { in: query, name: maxPrayerCount, description: "R1 prayer counts are always zero.", schema: { type: integer, minimum: 0 } }
   *       - { in: query, name: page, schema: { type: integer, minimum: 1, default: 1 } }
   *       - { in: query, name: pageSize, schema: { type: integer, minimum: 1, maximum: 50, default: 50 } }
   *     responses:
   *       200:
   *         description: A page of active requests and matching categories.
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/PrayerPageEnvelope' }
   *       400: { description: Invalid filters or pagination. }
   *       401: { description: Authentication required. }
   */
  router.get(
    "/wall",
    auth.requireUser,
    handle(controller.wall),
  );

  /**
   * @openapi
   * /v1/prayers/mine:
   *   get:
   *     tags: [Prayers]
   *     summary: List the current user's prayer threads and their latest R1 round state
   *     security: [{ bearerAuth: [] }]
   *     parameters:
   *       - { in: query, name: page, schema: { type: integer, minimum: 1, default: 1 } }
   *       - { in: query, name: pageSize, schema: { type: integer, minimum: 1, maximum: 50, default: 50 } }
   *     responses:
   *       200:
   *         description: A page of requests owned by the caller. Expired rounds retain their request text and metadata.
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/PrayerPageEnvelope' }
   *       400: { description: Invalid pagination. }
   *       401: { description: Authentication required. }
   */
  router.get(
    "/mine",
    auth.requireUser,
    handle(controller.mine),
  );

  /**
   * @openapi
   * /v1/prayers/history:
   *   get:
   *     tags: [Prayers]
   *     summary: List the caller's completed durable requests and ordered R1 rounds
   *     security: [{ bearerAuth: [] }]
   *     parameters:
   *       - { in: query, name: page, schema: { type: integer, minimum: 1, default: 1 } }
   *       - { in: query, name: pageSize, schema: { type: integer, minimum: 1, maximum: 50, default: 50 } }
   *     responses:
   *       200:
   *         description: Request-level history. R1 has no voice prayers, answers, or participants, so their values are truthful zero/null/empty values.
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/PrayerHistoryPageEnvelope' }
   *       400: { description: Invalid pagination. }
   *       401: { description: Authentication required. }
   */
  router.get(
    "/history",
    auth.requireUser,
    handle(controller.history),
  );

  return router;
}
