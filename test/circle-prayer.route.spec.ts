import express, { NextFunction, Request, Response } from "express";
import { expect } from "chai";
import { describe, it } from "mocha";
import request from "supertest";
import { Auth } from "../src/middleware/auth.middleware";
import { CirclePrayerErrors } from "../src/models/circle-prayer.model";
import { createCircleRouter } from "../src/routes/circle.route";
import defaultService from "../src/services/circle.service";
import defaultPrayerService, { CirclePrayerService } from "../src/services/circle-prayer.service";

const userId = "7a580b67-a324-42f4-938c-cb04d85c763e";
const circleId = "20000000-0000-4000-8000-000000000001";
const requestId = "30000000-0000-4000-8000-000000000001";

const prayerRequest = {
  id: requestId,
  circleId,
  authorId: userId,
  authorName: "Owner",
  title: "Strength for Sunday",
  status: "open",
  createdAt: "2026-12-11T10:00:00.000Z",
  answeredAt: null,
  prayedCount: 0,
  prayedByMe: false,
  savedByMe: false,
  mine: true,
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

function app(prayerService: CirclePrayerService, auth = authenticated()) {
  const server = express();
  server.use(express.json());
  server.use(
    "/api/v1/circles",
    createCircleRouter({ service: defaultService, prayerService, auth }),
  );
  return server;
}

describe("Circle prayer board routes", () => {
  it("validates identifiers, requires authentication, and lists a page as-is", async () => {
    let received: unknown;
    const page = { items: [prayerRequest], total: 1, page: 2, pageSize: 7 };
    const service = {
      ...defaultPrayerService,
      list: async (input: unknown) => {
        received = input;
        return page;
      },
    } as CirclePrayerService;
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) => res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    const invalidId = await request(app(service)).get("/api/v1/circles/not-a-uuid/prayers");
    const noAuth = await request(app(service, unauthenticated)).get(
      `/api/v1/circles/${circleId}/prayers`,
    );
    const ok = await request(app(service)).get(`/api/v1/circles/${circleId}/prayers?page=2&pageSize=7`);

    expect(invalidId.status).to.equal(400);
    expect(noAuth.status).to.equal(401);
    expect(ok.status).to.equal(200);
    expect(ok.body.message).to.deep.equal(page);
    expect(received).to.deep.equal({ circleId, userId, page: 2, pageSize: 7 });
  });

  it("creates a validated request and derives its author from authentication", async () => {
    let received: unknown;
    const service = {
      ...defaultPrayerService,
      create: async (input: unknown) => {
        received = input;
        return prayerRequest;
      },
    } as CirclePrayerService;

    const created = await request(app(service))
      .post(`/api/v1/circles/${circleId}/prayers`)
      .send({ title: "  Strength for Sunday  ", authorId: "ignored" });
    const invalid = await request(app(service))
      .post(`/api/v1/circles/${circleId}/prayers`)
      .send({ title: "   " });

    expect(created.status).to.equal(201);
    expect(created.body.message).to.deep.equal(prayerRequest);
    expect(received).to.deep.equal({ circleId, userId, title: "Strength for Sunday" });
    expect(invalid.status).to.equal(400);
    expect(invalid.body.code).to.equal("invalid_request");
  });

  it("accepts 61 characters and counts up to 400 trimmed grapheme clusters", async () => {
    const service = {
      ...defaultPrayerService,
      create: async ({ title }: { title: string }) => ({ ...prayerRequest, title }),
    } as CirclePrayerService;
    const endpoint = "/api/v1/circles/" + circleId + "/prayers";
    const server = app(service);
    const limit = "a".repeat(398) + "e\u0301" + "👩🏽‍💻";
    for (const title of ["x".repeat(61), limit]) {
      const result = await request(server).post(endpoint).send({ title: " " + title + " " });
      expect(result.status).to.equal(201);
      expect(result.body.message.title).to.equal(title);
    }
    const invalid = await request(server).post(endpoint).send({ title: limit + "🙏" });
    expect(invalid.status).to.equal(400);
    expect(invalid.body.code).to.equal("invalid_request");
  });

  it("validates the request identifier and maps prayer-board errors to their status and code", async () => {
    let prayInput: unknown;
    const service = {
      ...defaultPrayerService,
      prayFor: async (input: unknown) => {
        prayInput = input;
        throw CirclePrayerErrors.ownRequest();
      },
    } as CirclePrayerService;

    const invalidRequestId = await request(app(service)).post(
      `/api/v1/circles/${circleId}/prayers/not-a-uuid/pray`,
    );
    const ownRequest = await request(app(service)).post(
      `/api/v1/circles/${circleId}/prayers/${requestId}/pray`,
    );

    expect(invalidRequestId.status).to.equal(400);
    expect(ownRequest.status).to.equal(403);
    expect(ownRequest.body.code).to.equal("circle_prayer_own_request");
    expect(prayInput).to.deep.equal({ circleId, userId, requestId });
  });

  it("marks a request answered and returns the updated request", async () => {
    let received: unknown;
    const answered = { ...prayerRequest, status: "answered", answeredAt: "2026-12-11T10:05:00.000Z" };
    const service = {
      ...defaultPrayerService,
      answer: async (input: unknown) => {
        received = input;
        return answered;
      },
    } as CirclePrayerService;

    const res = await request(app(service)).post(
      `/api/v1/circles/${circleId}/prayers/${requestId}/answer`,
    );

    expect(res.status).to.equal(200);
    expect(res.body.message).to.deep.equal(answered);
    expect(received).to.deep.equal({ circleId, userId, requestId });
  });

  it("maps a non-author's attempt to mark a request answered to 403 with its own code", async () => {
    const service = {
      ...defaultPrayerService,
      answer: async () => {
        throw CirclePrayerErrors.notAuthor();
      },
    } as CirclePrayerService;

    const res = await request(app(service)).post(
      `/api/v1/circles/${circleId}/prayers/${requestId}/answer`,
    );

    expect(res.status).to.equal(403);
    expect(res.body.code).to.equal("circle_prayer_not_author");
  });

  it("toggles the save state and returns it", async () => {
    let received: unknown;
    const service = {
      ...defaultPrayerService,
      toggleSaved: async (input: unknown) => {
        received = input;
        return { savedByMe: true };
      },
    } as CirclePrayerService;

    const res = await request(app(service)).post(
      `/api/v1/circles/${circleId}/prayers/${requestId}/save`,
    );

    expect(res.status).to.equal(200);
    expect(res.body.message).to.deep.equal({ savedByMe: true });
    expect(received).to.deep.equal({ circleId, userId, requestId });
  });

  it("maps a not-found prayer request to 404 with its own code", async () => {
    const service = {
      ...defaultPrayerService,
      prayFor: async () => {
        throw CirclePrayerErrors.requestNotFound();
      },
    } as CirclePrayerService;

    const res = await request(app(service)).post(
      `/api/v1/circles/${circleId}/prayers/${requestId}/pray`,
    );

    expect(res.status).to.equal(404);
    expect(res.body).to.deep.equal({
      message: "This prayer request is not part of this Circle.",
      code: "circle_prayer_request_not_found",
    });
  });
});
