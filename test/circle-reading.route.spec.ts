import express, { NextFunction, Request, Response } from "express";
import { expect } from "chai";
import { describe, it } from "mocha";
import request from "supertest";
import { Auth } from "../src/middleware/auth.middleware";
import { CircleErrors } from "../src/models/circle.model";
import { CircleReadingErrors } from "../src/models/circle-reading.model";
import { createCircleRouter } from "../src/routes/circle.route";
import defaultService from "../src/services/circle.service";
import defaultPrayerService from "../src/services/circle-prayer.service";
import defaultActivityService from "../src/services/circle-activity.service";
import defaultReadingService, { CircleReadingService } from "../src/services/circle-reading.service";

const userId = "7a580b67-a324-42f4-938c-cb04d85c763e";
const circleId = "20000000-0000-4000-8000-000000000001";

const selection = {
  version: "en-asv",
  bookId: "john",
  chapter: 3,
  setBy: { userId, displayName: "Owner" },
  setAt: "2026-12-11T10:00:00.000Z",
  readCount: 2,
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

function app(readingService: CircleReadingService, auth = authenticated()) {
  const server = express();
  server.use(express.json());
  server.use(
    "/api/v1/circles",
    createCircleRouter({
      service: defaultService,
      prayerService: defaultPrayerService,
      activityService: defaultActivityService,
      readingService,
      auth,
    }),
  );
  return server;
}

describe("Circle shared reading routes", () => {
  it("validates the Circle identifier, requires authentication, and returns the current selection as-is", async () => {
    let received: unknown;
    const service = {
      ...defaultReadingService,
      current: async (input: unknown) => {
        received = input;
        return selection;
      },
    } as CircleReadingService;
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) => res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    const invalidId = await request(app(service)).get("/api/v1/circles/not-a-uuid/reading");
    const noAuth = await request(app(service, unauthenticated)).get(`/api/v1/circles/${circleId}/reading`);
    const ok = await request(app(service)).get(`/api/v1/circles/${circleId}/reading`);

    expect(invalidId.status).to.equal(400);
    expect(noAuth.status).to.equal(401);
    expect(ok.status).to.equal(200);
    expect(ok.body.message).to.deep.equal(selection);
    expect(received).to.deep.equal({ circleId, userId });
  });

  it("returns null when no selection has been set yet", async () => {
    const service = { ...defaultReadingService, current: async () => null } as CircleReadingService;

    const res = await request(app(service)).get(`/api/v1/circles/${circleId}/reading`);

    expect(res.status).to.equal(200);
    expect(res.body.message).to.equal(null);
  });

  it("creates a validated selection and derives its setter from authentication", async () => {
    let received: unknown;
    const service = {
      ...defaultReadingService,
      set: async (input: unknown) => {
        received = input;
        return selection;
      },
    } as CircleReadingService;

    const created = await request(app(service))
      .post(`/api/v1/circles/${circleId}/reading`)
      .send({ version: "en-asv", bookId: "john", chapter: 3, setBy: "ignored" });
    const invalid = await request(app(service))
      .post(`/api/v1/circles/${circleId}/reading`)
      .send({ version: "en-asv", bookId: "john" });

    expect(created.status).to.equal(201);
    expect(created.body.message).to.deep.equal(selection);
    expect(received).to.deep.equal({ circleId, userId, version: "en-asv", bookId: "john", chapter: 3 });
    expect(invalid.status).to.equal(400);
    expect(invalid.body.code).to.equal("invalid_request");
  });

  it("maps a forbidden change to 403 for an ordinary member", async () => {
    const service = {
      ...defaultReadingService,
      set: async () => {
        throw CircleErrors.forbidden();
      },
    } as CircleReadingService;

    const res = await request(app(service))
      .post(`/api/v1/circles/${circleId}/reading`)
      .send({ version: "en-asv", bookId: "john", chapter: 1 });

    expect(res.status).to.equal(403);
    expect(res.body.code).to.equal("circle_forbidden");
  });

  it("maps an invalid translation, book or chapter to 400 with its own code", async () => {
    const service = {
      ...defaultReadingService,
      set: async () => {
        throw CircleReadingErrors.invalidReference();
      },
    } as CircleReadingService;

    const res = await request(app(service))
      .post(`/api/v1/circles/${circleId}/reading`)
      .send({ version: "en-asv", bookId: "nowhere", chapter: 1 });

    expect(res.status).to.equal(400);
    expect(res.body.code).to.equal("circle_reading_invalid_reference");
  });

  it("maps a Circle-unavailable error to 409 for an archived or suspended Circle", async () => {
    const service = {
      ...defaultReadingService,
      set: async () => {
        throw CircleErrors.updateUnavailable();
      },
    } as CircleReadingService;

    const res = await request(app(service))
      .post(`/api/v1/circles/${circleId}/reading`)
      .send({ version: "en-asv", bookId: "john", chapter: 1 });

    expect(res.status).to.equal(409);
    expect(res.body.code).to.equal("circle_unavailable");
  });
});
