import express, { NextFunction, Request, Response } from "express";
import { expect } from "chai";
import { describe, it } from "mocha";
import request from "supertest";
import { Auth } from "../src/middleware/auth.middleware";
import { CircleErrors } from "../src/models/circle.model";
import { createCircleRouter } from "../src/routes/circle.route";
import defaultService from "../src/services/circle.service";
import defaultPrayerService from "../src/services/circle-prayer.service";
import defaultActivityService, { CircleActivityService } from "../src/services/circle-activity.service";

const userId = "7a580b67-a324-42f4-938c-cb04d85c763e";
const circleId = "20000000-0000-4000-8000-000000000001";
const requestId = "30000000-0000-4000-8000-000000000001";

const activity = {
  id: "40000000-0000-4000-8000-000000000001",
  circleId,
  kind: "prayer_asked",
  actorId: userId,
  actorName: "Owner",
  requestId,
  message: "Strength for Sunday",
  createdAt: "2026-12-11T10:00:00.000Z",
};

function authenticated(uid = userId): Auth {
  return {
    requireUser(req: Request, _res: Response, next: NextFunction) {
      req.user = { sub: uid };
      next();
    },
    optionalUser(_req: Request, _res: Response, next: NextFunction) {
      next();
    },
    requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  };
}

function app(activityService: CircleActivityService, auth = authenticated()) {
  const server = express();
  server.use(express.json());
  server.use(
    "/api/v1/circles",
    createCircleRouter({
      service: defaultService,
      prayerService: defaultPrayerService,
      activityService,
      auth,
    }),
  );
  return server;
}

describe("Circle activity feed routes", () => {
  it("validates the Circle identifier, requires authentication, and lists a page as-is", async () => {
    let received: unknown;
    const page = { items: [activity], total: 1, page: 2, pageSize: 7 };
    const service = {
      ...defaultActivityService,
      list: async (input: unknown) => {
        received = input;
        return page;
      },
    } as CircleActivityService;
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) => res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    const invalidId = await request(app(service)).get("/api/v1/circles/not-a-uuid/updates");
    const noAuth = await request(app(service, unauthenticated)).get(
      `/api/v1/circles/${circleId}/updates`,
    );
    const ok = await request(app(service)).get(`/api/v1/circles/${circleId}/updates?page=2&pageSize=7`);

    expect(invalidId.status).to.equal(400);
    expect(noAuth.status).to.equal(401);
    expect(ok.status).to.equal(200);
    expect(ok.body.message).to.deep.equal(page);
    expect(received).to.deep.equal({ circleId, userId, page: 2, pageSize: 7 });
  });

  it("requires page, consistent with the rest of the Circles API", async () => {
    const service = {
      ...defaultActivityService,
      list: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
    } as CircleActivityService;

    const res = await request(app(service)).get(`/api/v1/circles/${circleId}/updates`);

    expect(res.status).to.equal(400);
    expect(res.body.code).to.equal("invalid_request");
  });

  it("defaults pageSize to 20 when only page is supplied", async () => {
    let received: unknown;
    const service = {
      ...defaultActivityService,
      list: async (input: unknown) => {
        received = input;
        return { items: [], total: 0, page: 1, pageSize: 20 };
      },
    } as CircleActivityService;

    const res = await request(app(service)).get(`/api/v1/circles/${circleId}/updates?page=1`);

    expect(res.status).to.equal(200);
    expect(received).to.deep.equal({ circleId, userId, page: 1, pageSize: 20 });
  });

  it("rejects a pageSize above the allowed maximum", async () => {
    const service = { ...defaultActivityService, list: async () => ({ items: [], total: 0, page: 1, pageSize: 50 }) } as CircleActivityService;

    const res = await request(app(service)).get(`/api/v1/circles/${circleId}/updates?pageSize=500`);

    expect(res.status).to.equal(400);
  });

  it("maps a Circle-not-found error to 404 with its own code", async () => {
    const service = {
      ...defaultActivityService,
      list: async () => {
        throw CircleErrors.notFound();
      },
    } as CircleActivityService;

    const res = await request(app(service)).get(`/api/v1/circles/${circleId}/updates?page=1&pageSize=20`);

    expect(res.status).to.equal(404);
    expect(res.body.code).to.equal("circle_not_found");
  });
});
