import express, { NextFunction, Request, Response } from "express";
import { expect } from "chai";
import { describe, it } from "mocha";
import request from "supertest";
import { Auth } from "../src/middleware/auth.middleware";
import {
  PrayerHistoryPage,
  PrayerRequestErrors,
  PrayerRequestView,
} from "../src/models/prayer-request.model";
import { createPrayerRequestRouter } from "../src/routes/prayer-request.route";
import defaultService, {
  PrayerRequestService,
} from "../src/services/prayer-request.service";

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
    requireRole: () => (_req: Request, _res: Response, next: NextFunction) =>
      next(),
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
      wall: async () => ({
        items: [],
        categories: [],
        total: 0,
        page: 1,
        pageSize: 50,
      }),
      mine: async () => ({
        items: [],
        categories: [],
        total: 0,
        page: 1,
        pageSize: 50,
      }),
      history: async () => history,
    } satisfies PrayerRequestService;

    const res = await request(app(service))
      .post("/prayers/requests")
      .send({
        title: " Help with work ",
        category: " Career transition ",
        kind: "text",
        text: " Please pray. ",
        anonymous: true,
      });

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
      wall: async () => ({
        items: [],
        categories: [],
        total: 0,
        page: 1,
        pageSize: 50,
      }),
      mine: async () => ({
        items: [],
        categories: [],
        total: 0,
        page: 1,
        pageSize: 50,
      }),
      history: async () => history,
    } satisfies PrayerRequestService;
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) =>
        res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    expect(
      (
        await request(app(service, unauthenticated))
          .post("/prayers/requests")
          .send({})
      ).status,
    ).to.equal(401);
    expect(
      (
        await request(app(service))
          .post("/prayers/requests")
          .send({
            title: "Title",
            category: "x".repeat(61),
            kind: "text",
            text: "Text",
            anonymous: true,
          })
      ).status,
    ).to.equal(400);
    expect(
      (
        await request(app(service))
          .post("/prayers/requests")
          .send({
            title: "x".repeat(61),
            category: "Care",
            kind: "text",
            text: "Text",
            anonymous: true,
          })
      ).status,
    ).to.equal(400);
    expect(
      (
        await request(app(service))
          .post("/prayers/requests")
          .send({
            title: "Title",
            category: "Care",
            kind: "text",
            text: "x".repeat(401),
            anonymous: true,
          })
      ).status,
    ).to.equal(400);
  });

  it("creates a voice-only request when no x-prayer-text header is sent, unchanged for older clients", async () => {
    let received: unknown;
    const service = {
      ...defaultService,
      createVoice: async (input: unknown) => {
        received = input;
        return prayer;
      },
    } satisfies PrayerRequestService;

    const res = await request(app(service))
      .post("/prayers/requests/voice")
      .query({ title: "Family", category: "Care", anonymous: "true" })
      .set("Content-Type", "audio/wav")
      .send(Buffer.from([1, 2, 3]));

    expect(res.status).to.equal(201);
    expect(received).to.deep.equal({
      ownerId: "7a580b67-a324-42f4-938c-cb04d85c763e",
      title: "Family",
      category: "Care",
      text: null,
      anonymous: true,
    });
  });

  it("treats a whitespace-only x-prayer-text header as no text", async () => {
    let received: unknown;
    const service = {
      ...defaultService,
      createVoice: async (input: unknown) => {
        received = input;
        return prayer;
      },
    } satisfies PrayerRequestService;

    const res = await request(app(service))
      .post("/prayers/requests/voice")
      .query({ title: "Family", category: "Care", anonymous: "true" })
      .set("Content-Type", "audio/wav")
      .set("x-prayer-text", encodeURIComponent("   "))
      .send(Buffer.from([1, 2, 3]));

    expect(res.status).to.equal(201);
    expect((received as { text: unknown }).text).to.equal(null);
  });

  it("decodes percent-encoded written text from the x-prayer-text header, trimmed, for any language, and never through the URL", async () => {
    let received: unknown;
    const service = {
      ...defaultService,
      createVoice: async (input: unknown) => {
        received = input;
        return prayer;
      },
    } satisfies PrayerRequestService;
    const text = " 가족을 위해 기도해주세요 🙏 ";

    // The written text is set as a header value, never appended to .query(): the request line and
    // URL sent to the server contain only title/category/anonymous, exactly as a voice-only client
    // would send, which is what keeps it out of access logs, proxies, and any URL-based tooling.
    const res = await request(app(service))
      .post("/prayers/requests/voice")
      .query({ title: "Family", category: "Care", anonymous: "true" })
      .set("Content-Type", "audio/wav")
      .set("x-prayer-text", encodeURIComponent(text))
      .send(Buffer.from([1, 2, 3]));

    expect(res.status).to.equal(201);
    expect(received).to.deep.equal({
      ownerId: "7a580b67-a324-42f4-938c-cb04d85c763e",
      title: "Family",
      category: "Care",
      text: text.trim(),
      anonymous: true,
    });
  });

  it("rejects written text over 400 characters without ever echoing it back", async () => {
    let received: unknown;
    const service = {
      ...defaultService,
      createVoice: async (input: unknown) => {
        received = input;
        return prayer;
      },
    } satisfies PrayerRequestService;

    const res = await request(app(service))
      .post("/prayers/requests/voice")
      .query({ title: "Family", category: "Care", anonymous: "true" })
      .set("Content-Type", "audio/wav")
      .set("x-prayer-text", encodeURIComponent("x".repeat(401)))
      .send(Buffer.from([1, 2, 3]));

    expect(res.status).to.equal(400);
    expect(res.body).to.deep.equal({
      message: "Written text must be 400 characters or fewer.",
      code: "invalid_request",
    });
    expect(received).to.equal(undefined);
  });

  it("answers 400, not 500, for a malformed x-prayer-text header, without echoing it back", async () => {
    let received: unknown;
    const service = {
      ...defaultService,
      createVoice: async (input: unknown) => {
        received = input;
        return prayer;
      },
    } satisfies PrayerRequestService;

    const res = await request(app(service))
      .post("/prayers/requests/voice")
      .query({ title: "Family", category: "Care", anonymous: "true" })
      .set("Content-Type", "audio/wav")
      .set("x-prayer-text", "%not-valid-percent-encoding%zz")
      .send(Buffer.from([1, 2, 3]));

    expect(res.status).to.equal(400);
    expect(res.body).to.deep.equal({
      message: "The prayer text header is not validly encoded.",
      code: "invalid_request",
    });
    expect(received).to.equal(undefined);
  });

  it("validates page-size limits and forwards exact requested pagination values", async () => {
    let wallInput: unknown;
    let mineInput: unknown;
    const service = {
      ...defaultService,
      create: async () => prayer,
      wall: async (input: unknown) => {
        wallInput = input;
        return {
          items: [prayer],
          categories: ["Career transition"],
          total: 1,
          page: 2,
          pageSize: 7,
        };
      },
      mine: async (input: unknown) => {
        mineInput = input;
        return {
          items: [{ ...prayer, status: "expired" as const }],
          categories: [],
          total: 1,
          page: 3,
          pageSize: 4,
        };
      },
      history: async () => history,
    } satisfies PrayerRequestService;

    const wall = await request(app(service)).get(
      "/prayers/wall?q=work&sort=endingSoon&category=Career&page=2&pageSize=7",
    );
    const mine = await request(app(service)).get(
      "/prayers/mine?page=3&pageSize=4",
    );
    const tooLarge = await request(app(service)).get(
      "/prayers/wall?pageSize=51",
    );

    expect(wall.status).to.equal(200);
    expect(wall.body.message).to.deep.include({
      total: 1,
      page: 2,
      pageSize: 7,
    });
    expect(wallInput).to.deep.include({
      viewerId: "7a580b67-a324-42f4-938c-cb04d85c763e",
      page: 2,
      pageSize: 7,
      sort: "endingSoon",
    });
    expect(mine.body.message).to.deep.include({
      total: 1,
      page: 3,
      pageSize: 4,
    });
    expect(mineInput).to.deep.equal({
      ownerId: "7a580b67-a324-42f4-938c-cb04d85c763e",
      page: 3,
      pageSize: 4,
    });
    expect(tooLarge.status).to.equal(400);
  });

  it("serves owner-only grouped history with the mobile pagination contract", async () => {
    let received: unknown;
    const service = {
      ...defaultService,
      create: async () => prayer,
      wall: async () => ({
        items: [],
        categories: [],
        total: 0,
        page: 1,
        pageSize: 50,
      }),
      mine: async () => ({
        items: [],
        categories: [],
        total: 0,
        page: 1,
        pageSize: 50,
      }),
      history: async (input: unknown) => {
        received = input;
        return history;
      },
    } satisfies PrayerRequestService;

    const res = await request(app(service)).get(
      "/prayers/history?page=2&pageSize=7",
    );

    expect(res.status).to.equal(200);
    expect(res.body.message).to.deep.equal(history);
    expect(received).to.deep.equal({
      ownerId: "7a580b67-a324-42f4-938c-cb04d85c763e",
      page: 2,
      pageSize: 7,
    });
  });

  it("cancels the caller's own round through the authenticated PUT route", async () => {
    let received: { requestId: string; viewer: string } | undefined;
    const service = {
      ...defaultService,
      cancel: async (requestId: string, viewer: string) => {
        received = { requestId, viewer };
        return { cancelled: true };
      },
    } satisfies PrayerRequestService;

    const res = await request(app(service)).put(
      `/prayers/requests/${prayer.id}/cancelled`,
    );

    expect(res.status).to.equal(200);
    expect(res.body.message).to.deep.equal({ cancelled: true });
    expect(received).to.deep.equal({
      requestId: prayer.id,
      viewer: "7a580b67-a324-42f4-938c-cb04d85c763e",
    });
  });

  it("requires authentication to cancel a request", async () => {
    const service = { ...defaultService } satisfies PrayerRequestService;
    const noAuth: Auth = {
      requireUser(_req, res) {
        res.status(401).json({ message: "Authentication required." });
      },
      optionalUser(_req, _res, next) {
        next();
      },
      requireRole: () => (_req, res) => res.status(401).json({ message: "Authentication required." }),
    };

    const res = await request(app(service, noAuth)).put(
      `/prayers/requests/${prayer.id}/cancelled`,
    );

    expect(res.status).to.equal(401);
  });

  it("requires authentication for History and returns the documented open-request-limit error", async () => {
    const service = {
      ...defaultService,
      create: async () => {
        throw PrayerRequestErrors.openLimit();
      },
      wall: async () => ({
        items: [],
        categories: [],
        total: 0,
        page: 1,
        pageSize: 50,
      }),
      mine: async () => ({
        items: [],
        categories: [],
        total: 0,
        page: 1,
        pageSize: 50,
      }),
      history: async () => history,
    } satisfies PrayerRequestService;
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) =>
        res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    const historyResponse = await request(app(service, unauthenticated)).get(
      "/prayers/history",
    );
    const limitResponse = await request(app(service))
      .post("/prayers/requests")
      .send({
        title: "Title",
        category: "Care",
        kind: "text",
        text: "Text",
        anonymous: false,
      });

    expect(historyResponse.status).to.equal(401);
    expect(limitResponse.status).to.equal(409);
    expect(limitResponse.body).to.deep.equal({
      message: "You can have up to 3 open prayer requests.",
      code: "open_request_limit",
    });
  });

  it("returns a paginated, authenticated voice-response page for the requested round", async () => {
    let received: unknown;
    const page = {
      items: [
        {
          id: "30000000-0000-4000-8000-000000000001",
          requestId: prayer.id,
          roundId: prayer.roundId,
          contributor: {
            id: "40000000-0000-4000-8000-000000000001",
            name: "Maria",
          },
          responder: { name: "Maria", location: "Cebu" },
          durationMs: 12000,
          mimeType: "audio/wav",
          createdAt: "2026-12-06T12:00:00.000Z",
          audioExpiresAt: "2026-12-07T12:00:00.000Z",
          audioAvailable: true,
          audioUrl: `/v1/prayers/recordings/30000000-0000-4000-8000-000000000001/audio`,
          mine: false,
          transcript: null,
        },
      ],
      total: 21,
      page: 2,
      pageSize: 7,
    };
    const service = Object.assign({}, defaultService, {
      responses: async (input: unknown) => {
        received = input;
        return page;
      },
    });

    const res = await request(app(service as PrayerRequestService)).get(
      `/prayers/requests/${prayer.id}/prayers?roundId=${prayer.roundId}&page=2&pageSize=7`,
    );

    expect(res.status).to.equal(200);
    expect(res.body.message).to.deep.equal(page);
    expect(received).to.deep.equal({
      requestId: prayer.id,
      roundId: prayer.roundId,
      viewerId: "7a580b67-a324-42f4-938c-cb04d85c763e",
      page: 2,
      pageSize: 7,
    });
  });

  it("rejects invalid response pagination and requires authentication", async () => {
    const service = Object.assign({}, defaultService, {
      responses: async () => ({ items: [], total: 0, page: 1, pageSize: 50 }),
    });
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) =>
        res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    const invalid = await request(app(service as PrayerRequestService)).get(
      `/prayers/requests/${prayer.id}/prayers?roundId=${prayer.roundId}&page=0&pageSize=51`,
    );
    const noAuth = await request(
      app(service as PrayerRequestService, unauthenticated),
    ).get(`/prayers/requests/${prayer.id}/prayers?roundId=${prayer.roundId}`);

    expect(invalid.status).to.equal(400);
    expect(noAuth.status).to.equal(401);
  });

  it("keeps all 25 responses reachable across authenticated endpoint pages", async () => {
    const responses = Array.from({ length: 25 }, (_, index) => ({
      id: `response-${index}`,
    }));
    const service = Object.assign({}, defaultService, {
      responses: async (input: { page: number; pageSize: number }) => ({
        items: responses.slice(
          (input.page - 1) * input.pageSize,
          input.page * input.pageSize,
        ),
        total: responses.length,
        page: input.page,
        pageSize: input.pageSize,
      }),
    });
    const ids: string[] = [];

    for (const page of [1, 2, 3]) {
      const res = await request(app(service as PrayerRequestService)).get(
        `/prayers/requests/${prayer.id}/prayers?roundId=${prayer.roundId}&page=${page}&pageSize=10`,
      );

      expect(res.status).to.equal(200);
      expect(res.body.message.total).to.equal(25);
      expect(res.body.message.page).to.equal(page);
      expect(res.body.message.pageSize).to.equal(10);
      ids.push(
        ...res.body.message.items.map((item: { id: string }) => item.id),
      );
    }

    expect(ids).to.deep.equal(
      Array.from({ length: 25 }, (_, index) => `response-${index}`),
    );
    expect(new Set(ids).size).to.equal(25);
  });
});
