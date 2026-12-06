import express, { NextFunction, Request, Response } from "express";
import { expect } from "chai";
import { describe, it } from "mocha";
import request from "supertest";
import { Auth } from "../src/middleware/auth.middleware";
import { PrayerHistoryPage, PrayerRequestErrors, PrayerRequestView } from "../src/models/prayer-request.model";
import { createPrayerRequestRouter } from "../src/routes/prayer-request.route";
import defaultService, { PrayerRequestService } from "../src/services/prayer-request.service";

const prayer: PrayerRequestView = {
  id: "7a580b67-a324-42f4-938c-cb04d85c763e",
  roundId: "dfcb78bc-1cca-4112-a5d4-66f9e2bcaf59",
  roundNumber: 1,
  title: "Help with work",
  category: "Career transition",
  kind: "text",
  text: "Please pray for an interview.",
  anonymous: true,
  isMine: true,
  requester: { name: "Anonymous", location: "" },
  createdAt: "2026-12-06T12:00:00.000Z",
  day: "2026-12-06",
  dayStartedAt: "2026-12-06T12:00:00.000Z",
  expiresAt: "2026-12-07T12:00:00.000Z",
  status: "active",
  prayerCount: 0,
  full: false,
  saved: false,
  prayedToday: false,
  requestAudioUrl: null,
  requestDurationMs: null,
  prayers: [],
};

const history: PrayerHistoryPage = {
  items: [
    {
      id: prayer.id,
      title: prayer.title,
      category: prayer.category,
      kind: "text",
      text: prayer.text!,
      anonymous: true,
      createdAt: prayer.createdAt,
      people: 0,
      prayerIds: [],
      answered: false,
      postedToday: false,
      rounds: [
        {
          id: prayer.roundId,
          roundNumber: 1,
          startedAt: prayer.dayStartedAt,
          expiresAt: prayer.expiresAt,
          status: "expired",
          prayerCount: 0,
          answeredAt: null,
          prayers: [],
        },
      ],
    },
  ],
  total: 1,
  page: 2,
  pageSize: 7,
};

function authenticated(): Auth {
  return {
    requireUser(req: Request, _res: Response, next: NextFunction) {
      req.user = { sub: "7a580b67-a324-42f4-938c-cb04d85c763e" };
      next();
    },
    optionalUser(_req: Request, _res: Response, next: NextFunction) {
      next();
    },
    requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  };
}

function app(service: PrayerRequestService, auth = authenticated()) {
  const server = express();
  server.use(express.json());
  server.use("/prayers", createPrayerRequestRouter({ service, auth }));
  return server;
}

describe("Prayer request routes", () => {
  it("creates a validated free-text category request in the existing message envelope", async () => {
    let received: unknown;
    const service = {
      ...defaultService,
      create: async (input: unknown) => {
        received = input;
        return prayer;
      },
      wall: async () => ({ items: [], categories: [], total: 0, page: 1, pageSize: 50 }),
      mine: async () => ({ items: [], categories: [], total: 0, page: 1, pageSize: 50 }),
      history: async () => history,
    } satisfies PrayerRequestService;

    const res = await request(app(service))
      .post("/prayers/requests")
      .send({ title: " Help with work ", category: " Career transition ", kind: "text", text: " Please pray. ", anonymous: true });

    expect(res.status).to.equal(201);
    expect(res.body.message).to.deep.equal(prayer);
    expect(received).to.deep.equal({
      ownerId: "7a580b67-a324-42f4-938c-cb04d85c763e",
      title: "Help with work",
      category: "Career transition",
      kind: "text",
      text: "Please pray.",
      anonymous: true,
    });
  });

  it("rejects unauthenticated creation and values beyond the mobile title, text, and category limits", async () => {
    const service = {
      ...defaultService,
      create: async () => prayer,
      wall: async () => ({ items: [], categories: [], total: 0, page: 1, pageSize: 50 }),
      mine: async () => ({ items: [], categories: [], total: 0, page: 1, pageSize: 50 }),
      history: async () => history,
    } satisfies PrayerRequestService;
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) => res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    expect((await request(app(service, unauthenticated)).post("/prayers/requests").send({})).status).to.equal(401);
    expect(
      (
        await request(app(service))
          .post("/prayers/requests")
          .send({ title: "Title", category: "x".repeat(61), kind: "text", text: "Text", anonymous: true })
      ).status,
    ).to.equal(400);
    expect(
      (
        await request(app(service))
          .post("/prayers/requests")
          .send({ title: "x".repeat(61), category: "Care", kind: "text", text: "Text", anonymous: true })
      ).status,
    ).to.equal(400);
    expect(
      (
        await request(app(service))
          .post("/prayers/requests")
          .send({ title: "Title", category: "Care", kind: "text", text: "x".repeat(401), anonymous: true })
      ).status,
    ).to.equal(400);
  });

  it("validates page-size limits and forwards exact requested pagination values", async () => {
    let wallInput: unknown;
    let mineInput: unknown;
    const service = {
      ...defaultService,
      create: async () => prayer,
      wall: async (input: unknown) => {
        wallInput = input;
        return { items: [prayer], categories: ["Career transition"], total: 1, page: 2, pageSize: 7 };
      },
      mine: async (input: unknown) => {
        mineInput = input;
        return { items: [{ ...prayer, status: "expired" as const }], categories: [], total: 1, page: 3, pageSize: 4 };
      },
      history: async () => history,
    } satisfies PrayerRequestService;

    const wall = await request(app(service)).get("/prayers/wall?q=work&sort=endingSoon&category=Career&page=2&pageSize=7");
    const mine = await request(app(service)).get("/prayers/mine?page=3&pageSize=4");
    const tooLarge = await request(app(service)).get("/prayers/wall?pageSize=51");

    expect(wall.status).to.equal(200);
    expect(wall.body.message).to.deep.include({ total: 1, page: 2, pageSize: 7 });
    expect(wallInput).to.deep.include({ viewerId: "7a580b67-a324-42f4-938c-cb04d85c763e", page: 2, pageSize: 7, sort: "endingSoon" });
    expect(mine.body.message).to.deep.include({ total: 1, page: 3, pageSize: 4 });
    expect(mineInput).to.deep.equal({ ownerId: "7a580b67-a324-42f4-938c-cb04d85c763e", page: 3, pageSize: 4 });
    expect(tooLarge.status).to.equal(400);
  });

  it("serves owner-only grouped history with the mobile pagination contract", async () => {
    let received: unknown;
    const service = {
      ...defaultService,
      create: async () => prayer,
      wall: async () => ({ items: [], categories: [], total: 0, page: 1, pageSize: 50 }),
      mine: async () => ({ items: [], categories: [], total: 0, page: 1, pageSize: 50 }),
      history: async (input: unknown) => {
        received = input;
        return history;
      },
    } satisfies PrayerRequestService;

    const res = await request(app(service)).get("/prayers/history?page=2&pageSize=7");

    expect(res.status).to.equal(200);
    expect(res.body.message).to.deep.equal(history);
    expect(received).to.deep.equal({ ownerId: "7a580b67-a324-42f4-938c-cb04d85c763e", page: 2, pageSize: 7 });
  });

  it("requires authentication for History and returns the documented open-request-limit error", async () => {
    const service = {
      ...defaultService,
      create: async () => {
        throw PrayerRequestErrors.openLimit();
      },
      wall: async () => ({ items: [], categories: [], total: 0, page: 1, pageSize: 50 }),
      mine: async () => ({ items: [], categories: [], total: 0, page: 1, pageSize: 50 }),
      history: async () => history,
    } satisfies PrayerRequestService;
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) => res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    const historyResponse = await request(app(service, unauthenticated)).get("/prayers/history");
    const limitResponse = await request(app(service))
      .post("/prayers/requests")
      .send({ title: "Title", category: "Care", kind: "text", text: "Text", anonymous: false });

    expect(historyResponse.status).to.equal(401);
    expect(limitResponse.status).to.equal(409);
    expect(limitResponse.body).to.deep.equal({
      message: "You can have up to 3 open prayer requests.",
      code: "open_request_limit",
    });
  });
});
