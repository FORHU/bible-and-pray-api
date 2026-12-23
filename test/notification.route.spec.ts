import express, { NextFunction, Request, Response } from "express";
import { expect } from "chai";
import { describe, it } from "mocha";
import request from "supertest";
import { Auth } from "../src/middleware/auth.middleware";
import { NotificationError } from "../src/models/notification.model";
import { createNotificationRouter } from "../src/routes/notification.route";
import defaultService, { NotificationService } from "../src/services/notification.service";

const userId = "7a580b67-a324-42f4-938c-cb04d85c763e";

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

function app(service: Partial<NotificationService>, auth = authenticated()) {
  const server = express();
  server.use(express.json());
  server.use("/api/v1/notifications", createNotificationRouter({ service: { ...defaultService, ...service } as NotificationService, auth }));
  return server;
}

const settings = {
  timeZone: "Asia/Manila",
  morningEnabled: true,
  morningTime: "07:00",
  eveningEnabled: false,
  eveningTime: "20:00",
  prayerEnabled: true,
  reminderPrompted: false,
};

describe("Notification routes", () => {
  it("registers this phone for the signed-in account", async () => {
    let received: unknown[] = [];
    const server = app({
      registerDevice: async (...args: unknown[]) => {
        received = args;
        return { registered: true };
      },
    } as Partial<NotificationService>);

    const ok = await request(server)
      .post("/api/v1/notifications/devices")
      .send({ token: " fcm-token ", platform: "android", locale: "tl", appVersion: "1.2.0", timeZone: "Asia/Manila" });
    const noPlatform = await request(server).post("/api/v1/notifications/devices").send({ token: "t" });
    const web = await request(server).post("/api/v1/notifications/devices").send({ token: "t", platform: "web" });

    expect(ok.status).to.equal(200);
    expect(ok.body).to.deep.equal({ message: { registered: true } });
    expect(received).to.deep.equal([
      userId,
      { token: "fcm-token", platform: "android", locale: "tl", appVersion: "1.2.0", timeZone: "Asia/Manila" },
    ]);
    expect(noPlatform.status).to.equal(400);
    expect(web.status).to.equal(400);
  });

  it("forgets this phone on sign-out", async () => {
    let received: unknown[] = [];
    const server = app({
      removeDevice: async (...args: unknown[]) => {
        received = args;
        return { removed: true };
      },
    } as Partial<NotificationService>);

    const ok = await request(server).delete("/api/v1/notifications/devices/fcm%3Atoken");
    expect(ok.status).to.equal(200);
    expect(received).to.deep.equal([userId, "fcm:token"]);
  });

  it("reads and changes settings, refusing bad times and an empty change", async () => {
    let change: unknown;
    const server = app({
      settings: async () => settings,
      updateSettings: async (_uid: string, input: unknown) => {
        change = input;
        return { ...settings, eveningEnabled: true };
      },
    } as Partial<NotificationService>);

    const read = await request(server).get("/api/v1/notifications/settings");
    const ok = await request(server).put("/api/v1/notifications/settings").send({ eveningEnabled: true, eveningTime: "21:30" });
    const badTime = await request(server).put("/api/v1/notifications/settings").send({ morningTime: "7am" });
    const empty = await request(server).put("/api/v1/notifications/settings").send({});
    const unprompt = await request(server).put("/api/v1/notifications/settings").send({ reminderPrompted: false });

    expect(read.status).to.equal(200);
    expect(read.headers["cache-control"]).to.equal("no-cache");
    expect(read.body).to.deep.equal({ message: settings });
    expect(ok.status).to.equal(200);
    expect(change).to.deep.equal({ eveningEnabled: true, eveningTime: "21:30" });
    expect([badTime.status, empty.status, unprompt.status]).to.deep.equal([400, 400, 400]);
  });

  it("passes a bad time zone back as a 400 with its code", async () => {
    const server = app({
      updateSettings: async () => {
        throw new NotificationError(400, "invalid_time_zone", "That time zone is not recognised.");
      },
    } as Partial<NotificationService>);

    const response = await request(server).put("/api/v1/notifications/settings").send({ timeZone: "Mars/Olympus" });
    expect(response.status).to.equal(400);
    expect(JSON.stringify(response.body)).to.contain("invalid_time_zone");
  });

  it("requires a signed-in account", async () => {
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) => res.status(401).json({ message: "Unauthorized" }),
    } as Auth;
    const response = await request(app({}, unauthenticated)).get("/api/v1/notifications/settings");
    expect(response.status).to.equal(401);
  });
});
