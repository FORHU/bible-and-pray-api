import express from "express";
import { createCircleController } from "../controllers/circle.controller";
import { Auth, auth as defaultAuth } from "../middleware/auth.middleware";
import { CircleService } from "../services/circle.service";
import defaultService from "../services/circle.service";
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
 */
export function createCircleRouter({
  service = defaultService,
  auth = defaultAuth,
}: {
  service?: CircleService;
  auth?: Auth;
} = {}) {
  const router = express.Router();
  const controller = createCircleController(service);

  router.param("id", (_req, res, next, id) => {
    if (validate(res, uuidParam, id)) next();
  });
  router.param("inviteId", (_req, res, next, id) => {
    if (validate(res, uuidParam, id)) next();
  });
  router.param("userId", (_req, res, next, id) => {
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

  return router;
}
