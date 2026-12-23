import express, { NextFunction, Request, Response } from "express";
import { expect } from "chai";
import { describe, it } from "mocha";
import request from "supertest";
import { Auth } from "../src/middleware/auth.middleware";
import { createHomeRouter } from "../src/routes/home.route";
import { HomeStats, HomeStatsService } from "../src/services/home-stats.service";

const userId = "7a580b67-a324-42f4-938c-cb04d85c763e";

function authenticated(): Auth {
  return {
    requireUser(req: Request, _res: Response, next: NextFunction) {
      req.user = { sub: userId };
      next();
    },
    optionalUser(_req: Request, _res: Response, next: NextFunction) {
      next();
    },
    requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  };
}

function rejecting(): Auth {
  return {
    requireUser(_req: Request, res: Response) {
      res.status(401).json({ message: "Unauthorized" });
    },
    optionalUser(_req: Request, _res: Response, next: NextFunction) {
      next();
    },
    requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  };
}

function appWith(service: HomeStatsService, auth: Auth) {
  const app = express();
  app.use("/api/v1/home", createHomeRouter({ service, auth }));
  return app;
}

const stubService = (stats: HomeStats, calls: { count: number } = { count: 0 }): HomeStatsService => ({
  async stats() {
    calls.count += 1;
    return stats;
  },
});

describe("Home stats route", () => {
  const counts: HomeStats = { voicesTotal: 128, requestsToday: 37, prayersTotal: 1204 };

  it("answers with the three counters inside the usual message envelope", async () => {
    const response = await request(appWith(stubService(counts), authenticated())).get("/api/v1/home/stats");

    expect(response.status).to.equal(200);
    expect(response.body).to.deep.equal({ message: counts });
  });

  it("asks the service once per request and never caches the answer", async () => {
    const calls = { count: 0 };
    const app = appWith(stubService(counts, calls), authenticated());

    const response = await request(app).get("/api/v1/home/stats");

    expect(calls.count).to.equal(1);
    expect(response.headers["cache-control"]).to.equal("no-cache");
  });

  it("needs a signed-in caller", async () => {
    const calls = { count: 0 };
    const response = await request(appWith(stubService(counts, calls), rejecting())).get("/api/v1/home/stats");

    expect(response.status).to.equal(401);
    expect(calls.count).to.equal(0, "the service must not run for an unauthenticated caller");
  });

  it("reports a failing count as a server error rather than a half-filled body", async () => {
    const broken: HomeStatsService = {
      async stats() {
        throw new Error("database unavailable");
      },
    };

    const response = await request(appWith(broken, authenticated())).get("/api/v1/home/stats");

    expect(response.status).to.equal(500);
    expect(response.body).to.not.have.nested.property("message.voicesTotal");
  });
});
