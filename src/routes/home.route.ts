import express from "express";
import { Auth, auth as defaultAuth } from "../middleware/auth.middleware";
import defaultService, { HomeStatsService } from "../services/home-stats.service";
import { handle } from "../utils/http.util";

/**
 * Home's own figures, mounted at /v1/home:
 * - GET /stats
 *
 * @openapi
 * /v1/home/stats:
 *   get:
 *     tags: [Home]
 *     summary: The counts behind Home's "Happening today" line
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Three totals, read from the tables rather than from a page of a list.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [message]
 *               properties:
 *                 message:
 *                   type: object
 *                   required: [voicesTotal, requestsToday, prayersTotal]
 *                   properties:
 *                     voicesTotal:
 *                       type: integer
 *                       description: Verse recordings that have not been removed, across every translation.
 *                       example: 128
 *                     requestsToday:
 *                       type: integer
 *                       description: Prayer requests opened during the current Asia/Manila calendar day.
 *                       example: 37
 *                     prayersTotal:
 *                       type: integer
 *                       description: Voice prayers given, across every request and round.
 *                       example: 1204
 *       401:
 *         description: No or invalid bearer token.
 */
export function createHomeRouter({ service = defaultService, auth = defaultAuth }: { service?: HomeStatsService; auth?: Auth } = {}) {
  const router = express.Router();

  router.get(
    "/stats",
    auth.requireUser,
    handle(async (_req, res) => {
      // Counts move as people read and pray, so they are never cached.
      res.set("Cache-Control", "no-cache").json({ message: await service.stats() });
    }),
  );

  return router;
}
