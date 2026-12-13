import express from "express";
import { createCircleController } from "../controllers/circle.controller";
import { createCirclePrayerController } from "../controllers/circle-prayer.controller";
import { createCircleActivityController } from "../controllers/circle-activity.controller";
import { Auth, auth as defaultAuth } from "../middleware/auth.middleware";
import { CircleService } from "../services/circle.service";
import defaultService from "../services/circle.service";
import { CirclePrayerService } from "../services/circle-prayer.service";
import defaultPrayerService from "../services/circle-prayer.service";
import { CircleActivityService } from "../services/circle-activity.service";
import defaultActivityService from "../services/circle-activity.service";
import { createCircleReadingController } from "../controllers/circle-reading.controller";
import { CircleReadingService } from "../services/circle-reading.service";
import defaultReadingService from "../services/circle-reading.service";
import { handle, uuidParam, validate } from "../utils/http.util";

/**
 * Circle membership and access, mounted at /v1/circles:
 * - GET    /
 * - POST   /
 * - GET    /discover
 * - GET    /:id
 * - POST   /:id/membership
 * - DELETE /:id/membership
 * - POST   /invitations/redeem
 * - POST   /:id/invitations
 * - DELETE /:id/invitations/:inviteId
 * - GET    /:id/members
 * - DELETE /:id/members/:userId
 * - PATCH  /:id
 * - GET    /:id/prayers
 * - POST   /:id/prayers
 * - POST   /:id/prayers/:requestId/pray
 * - POST   /:id/prayers/:requestId/answer
 * - POST   /:id/prayers/:requestId/save
 * - GET    /:id/updates
 * - GET    /:id/reading
 * - POST   /:id/reading
 */
export function createCircleRouter({
  service = defaultService,
  prayerService = defaultPrayerService,
  activityService = defaultActivityService,
  readingService = defaultReadingService,
  auth = defaultAuth,
}: {
  service?: CircleService;
  prayerService?: CirclePrayerService;
  activityService?: CircleActivityService;
  readingService?: CircleReadingService;
  auth?: Auth;
} = {}) {
  const router = express.Router();
  const controller = createCircleController(service);
  const prayerController = createCirclePrayerController(prayerService);
  const activityController = createCircleActivityController(activityService);
  const readingController = createCircleReadingController(readingService);

  router.param("id", (_req, res, next, id) => {
    if (validate(res, uuidParam, id)) next();
  });
  router.param("inviteId", (_req, res, next, id) => {
    if (validate(res, uuidParam, id)) next();
  });
  router.param("userId", (_req, res, next, id) => {
    if (validate(res, uuidParam, id)) next();
  });
  router.param("requestId", (_req, res, next, id) => {
    if (validate(res, uuidParam, id)) next();
  });

  router.get("/", auth.requireUser, handle(controller.list));
  router.post("/", auth.requireUser, handle(controller.create));
  router.get("/discover", auth.requireUser, handle(controller.discover));
  router.post(
    "/invitations/redeem",
    auth.requireUser,
    handle(controller.redeemInvite),
  );
  router.get("/:id/members", auth.requireUser, handle(controller.members));
  router.delete(
    "/:id/members/:userId",
    auth.requireUser,
    handle(controller.removeMember),
  );
  router.post(
    "/:id/invitations",
    auth.requireUser,
    handle(controller.createInvite),
  );
  router.delete(
    "/:id/invitations/:inviteId",
    auth.requireUser,
    handle(controller.revokeInvite),
  );
  router.post(
    "/:id/membership",
    auth.requireUser,
    handle(controller.joinPublic),
  );
  router.delete(
    "/:id/membership",
    auth.requireUser,
    handle(controller.leave),
  );
  router.get("/:id", auth.requireUser, handle(controller.detail));
  router.patch("/:id", auth.requireUser, handle(controller.update));

  router.get("/:id/prayers", auth.requireUser, handle(prayerController.list));
  router.post("/:id/prayers", auth.requireUser, handle(prayerController.create));
  router.post(
    "/:id/prayers/:requestId/pray",
    auth.requireUser,
    handle(prayerController.prayFor),
  );
  router.post(
    "/:id/prayers/:requestId/answer",
    auth.requireUser,
    handle(prayerController.answer),
  );
  router.post(
    "/:id/prayers/:requestId/save",
    auth.requireUser,
    handle(prayerController.toggleSaved),
  );

  router.get("/:id/updates", auth.requireUser, handle(activityController.list));

  router.get("/:id/reading", auth.requireUser, handle(readingController.current));
  router.post("/:id/reading", auth.requireUser, handle(readingController.set));

  return router;
}
