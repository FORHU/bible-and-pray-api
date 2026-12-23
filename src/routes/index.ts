import express from "express";
import authRouter from "./auth.route";
import todoRouter from "./todo.route";
import { createBibleRouter } from "./bible.route";
import { createAdminRouter } from "./admin.route";
import { createReadingRouter } from "./reading.route";
import { createStoreRouter } from "./store.route";
import { createVoiceOverRouter } from "./voice-over.route";
import { createPrayerRequestRouter } from "./prayer-request.route";
import { createCircleRouter } from "./circle.route";
import { createHomeRouter } from "./home.route";
import { createNotificationRouter } from "./notification.route";

const router = express.Router();

/**
 * @openapi
 * /v1:
 *   get:
 *     tags: [Health]
 *     summary: API welcome/health check
 *     responses:
 *       200:
 *         description: The API is up.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: "Welcome to my API" }
 */
router.get("/v1", (_, res) => {
  res.json({
    message: "Welcome to my API",
  });
});

router.use("/v1/auth", authRouter);
router.use("/v1/todos", todoRouter);
router.use("/v1/bible", createBibleRouter());
router.use("/v1", createVoiceOverRouter());
router.use("/v1/prayers", createPrayerRequestRouter());
router.use("/v1/home", createHomeRouter());
router.use("/v1/circles", createCircleRouter());
router.use("/v1", createReadingRouter());
router.use("/v1/admin", createAdminRouter());
router.use("/v1/store", createStoreRouter());
router.use("/v1/notifications", createNotificationRouter());

export default router;
