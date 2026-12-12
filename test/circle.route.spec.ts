import express, { NextFunction, Request, Response } from "express";
import { expect } from "chai";
import { describe, it } from "mocha";
import request from "supertest";
import { Auth } from "../src/middleware/auth.middleware";
import { CircleErrors } from "../src/models/circle.model";
import { createCircleRouter } from "../src/routes/circle.route";
import defaultService, { CircleService } from "../src/services/circle.service";

const ownerId = "7a580b67-a324-42f4-938c-cb04d85c763e";
const circleId = "20000000-0000-4000-8000-000000000001";
const inviteId = "30000000-0000-4000-8000-000000000001";
const code = "A".repeat(43);

const circle = {
  id: circleId,
  name: "Davao Bible Study",
  description: null,
  visibility: "public",
  status: "active",
  language: null,
  country: null,
  role: null,
  joined: false,
  createdAt: "2026-12-07T12:00:00.000Z",
  updatedAt: "2026-12-07T12:00:00.000Z",
};

function authenticated(userId = ownerId): Auth {
  return {
    requireUser(req: Request, _res: Response, next: NextFunction) {
      req.user = { sub: userId };
      next();
    },
    optionalUser(_req: Request, _res: Response, next: NextFunction) {
      next();
    },
    requireRole: () => (_req: Request, _res: Response, next: NextFunction) =>
      next(),
  };
}

function app(service: CircleService, auth = authenticated()) {
  const server = express();
  server.use(express.json());
  server.use("/api/v1/circles", createCircleRouter({ service, auth }));
  return server;
}

describe("Circle routes", () => {
  it("creates a validated Circle and derives its owner from authentication", async () => {
    let received: unknown;
    const created = {
      id: "20000000-0000-4000-8000-000000000001",
      name: "Davao Bible Study",
      description: "Weekly reading",
      visibility: "private",
      status: "active",
      language: "English",
      country: "Philippines",
      role: "owner",
      joined: true,
      createdAt: "2026-12-07T12:00:00.000Z",
      updatedAt: "2026-12-07T12:00:00.000Z",
    };
    const service = {
      ...defaultService,
      create: async (input: unknown) => {
        received = input;
        return created;
      },
    } as CircleService;

    const res = await request(app(service))
      .post("/api/v1/circles")
      .send({
        name: " Davao Bible Study ",
        description: " Weekly reading ",
        visibility: "private",
        language: " English ",
        country: " Philippines ",
        ownerId: "80000000-0000-4000-8000-000000000008",
        role: "admin",
        status: "suspended",
      });

    expect(res.status).to.equal(201);
    expect(res.body.message).to.deep.equal(created);
    expect(received).to.deep.equal({
      ownerId,
      name: "Davao Bible Study",
      description: "Weekly reading",
      visibility: "private",
      language: "English",
      country: "Philippines",
    });
  });

  it("rejects unauthenticated creation and invalid Circle fields before calling the service", async () => {
    let called = false;
    const service = {
      ...defaultService,
      create: async () => {
        called = true;
        throw new Error("must not be called");
      },
    } as CircleService;
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) =>
        res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    const noAuth = await request(app(service, unauthenticated))
      .post("/api/v1/circles")
      .send({ name: "Study", visibility: "public" });
    const invalid = await request(app(service))
      .post("/api/v1/circles")
      .send({ name: "   ", visibility: "shared" });

    expect(noAuth.status).to.equal(401);
    expect(invalid.status).to.equal(400);
    expect(invalid.body.code).to.equal("invalid_request");
    expect(called).to.equal(false);
  });

  it("paginates the caller's Circles and public discovery with the shared page contract", async () => {
    let listInput: unknown;
    let discoverInput: unknown;
    const page = { items: [circle], total: 1, page: 2, pageSize: 7 };
    const service = {
      ...defaultService,
      list: async (input: unknown) => {
        listInput = input;
        return page;
      },
      discover: async (input: unknown) => {
        discoverInput = input;
        return page;
      },
    } as CircleService;

    const list = await request(app(service)).get(
      "/api/v1/circles?page=2&pageSize=7",
    );
    const discover = await request(app(service)).get(
      "/api/v1/circles/discover?q=study&page=2&pageSize=7",
    );
    const tooLarge = await request(app(service)).get(
      "/api/v1/circles/discover?pageSize=51",
    );

    expect(list.status).to.equal(200);
    expect(list.body.message).to.deep.equal(page);
    expect(listInput).to.deep.equal({ userId: ownerId, page: 2, pageSize: 7 });
    expect(discover.status).to.equal(200);
    expect(discoverInput).to.deep.equal({
      userId: ownerId,
      q: "study",
      page: 2,
      pageSize: 7,
    });
    expect(tooLarge.status).to.equal(400);
  });

  it("validates Circle identifiers and requires authentication for Circle details", async () => {
    let called = false;
    const service = {
      ...defaultService,
      detail: async () => {
        called = true;
        return circle;
      },
    } as CircleService;
    const unauthenticated = {
      ...authenticated(),
      requireUser: (_req: Request, res: Response) =>
        res.status(401).json({ message: "Unauthorized" }),
    } as Auth;

    const invalidId = await request(app(service)).get(
      "/api/v1/circles/not-a-uuid",
    );
    const noAuth = await request(app(service, unauthenticated)).get(
      `/api/v1/circles/${circleId}`,
    );

    expect(invalidId.status).to.equal(400);
    expect(noAuth.status).to.equal(401);
    expect(called).to.equal(false);
  });

  it("returns 404 for inaccessible private details without exposing the Circle", async () => {
    const service = {
      ...defaultService,
      detail: async () => {
        throw CircleErrors.notFound();
      },
    } as CircleService;

    const res = await request(app(service)).get(`/api/v1/circles/${circleId}`);

    expect(res.status).to.equal(404);
    expect(res.body).to.deep.equal({
      message: "Circle not found.",
      code: "circle_not_found",
    });
    expect(JSON.stringify(res.body)).to.not.contain("Private Circle");
  });

  it("returns 201 for a new public join and 200 for an idempotent duplicate", async () => {
    let calls = 0;
    const service = {
      ...defaultService,
      joinPublic: async (id: string, userId: string) => {
        expect(id).to.equal(circleId);
        expect(userId).to.equal(ownerId);
        calls++;
        return {
          circle: { ...circle, role: "member", joined: true },
          joined: calls === 1,
        };
      },
    } as CircleService;

    const first = await request(app(service)).post(
      `/api/v1/circles/${circleId}/membership`,
    );
    const duplicate = await request(app(service)).post(
      `/api/v1/circles/${circleId}/membership`,
    );

    expect(first.status).to.equal(201);
    expect(duplicate.status).to.equal(200);
    expect(duplicate.body.message.joined).to.equal(false);
  });

  it("redeems an invitation without returning its stored hash", async () => {
    let received: unknown;
    const service = {
      ...defaultService,
      redeemInvite: async (input: unknown) => {
        received = input;
        return {
          circle: { ...circle, visibility: "private", role: "member", joined: true },
          joined: true,
        };
      },
    } as CircleService;

    const res = await request(app(service))
      .post("/api/v1/circles/invitations/redeem")
      .send({ code });

    expect(res.status).to.equal(201);
    expect(received).to.deep.equal({ userId: ownerId, code });
    expect(res.body.message.circle.visibility).to.equal("private");
    expect(JSON.stringify(res.body)).to.not.contain("codeHash");
  });

  it("creates and revokes invitations through separate owner-authorized actions", async () => {
    let createInput: unknown;
    let revokeInput: unknown;
    const service = {
      ...defaultService,
      createInvite: async (input: unknown) => {
        createInput = input;
        return {
          id: inviteId,
          code,
          type: "single_use",
          expiresAt: null,
          maxUses: 1,
        };
      },
      revokeInvite: async (input: unknown) => {
        revokeInput = input;
        return { revoked: true as const };
      },
    } as CircleService;

    const created = await request(app(service))
      .post(`/api/v1/circles/${circleId}/invitations`)
      .send({ type: "single_use", maxUses: 1 });
    const invalid = await request(app(service))
      .post(`/api/v1/circles/${circleId}/invitations`)
      .send({ type: "single_use", maxUses: 2 });
    const revoked = await request(app(service)).delete(
      `/api/v1/circles/${circleId}/invitations/${inviteId}`,
    );

    expect(created.status).to.equal(201);
    expect(createInput).to.deep.equal({
      circleId,
      userId: ownerId,
      type: "single_use",
      expiresAt: null,
      maxUses: 1,
      rotate: false,
    });
    expect(JSON.stringify(created.body)).to.not.contain("codeHash");
    expect(invalid.status).to.equal(400);
    expect(revoked.status).to.equal(200);
    expect(revokeInput).to.deep.equal({
      circleId,
      inviteId,
      userId: ownerId,
    });
  });

  it("lists Circle members without exposing a total count or sensitive account fields", async () => {
    let received: unknown;
    const members = {
      items: [
        {
          userId: ownerId,
          displayName: "Circle Owner",
          role: "owner",
          joinedAt: "2026-12-07T12:00:00.000Z",
        },
      ],
      page: 2,
      pageSize: 7,
      hasMore: false,
    };
    const service = {
      ...defaultService,
      members: async (input: unknown) => {
        received = input;
        return members;
      },
    } as CircleService;

    const res = await request(app(service)).get(
      `/api/v1/circles/${circleId}/members?page=2&pageSize=7`,
    );

    expect(res.status).to.equal(200);
    expect(res.body.message).to.deep.equal(members);
    expect(received).to.deep.equal({
      circleId,
      userId: ownerId,
      page: 2,
      pageSize: 7,
    });
    expect(JSON.stringify(res.body)).to.not.contain("email");
    expect(res.body.message).to.not.have.property("total");
    expect(res.body.message).to.not.have.property("memberCount");
  });

  it("updates only explicitly allowed Circle fields and preserves owner membership on leave", async () => {
    let updateInput: unknown;
    let leaveInput: unknown;
    const service = {
      ...defaultService,
      update: async (input: unknown) => {
        updateInput = input;
        return { ...circle, name: "Changed", visibility: "private", role: "owner", joined: true };
      },
      leave: async (id: string, userId: string) => {
        leaveInput = { id, userId };
        throw CircleErrors.ownerCannotLeave();
      },
    } as CircleService;

    const updated = await request(app(service))
      .patch(`/api/v1/circles/${circleId}`)
      .send({
        name: " Changed ",
        visibility: "private",
        ownerId: "80000000-0000-4000-8000-000000000008",
        status: "suspended",
        role: "admin",
      });
    const leave = await request(app(service)).delete(
      `/api/v1/circles/${circleId}/membership`,
    );

    expect(updated.status).to.equal(200);
    expect(updateInput).to.deep.equal({
      circleId,
      userId: ownerId,
      name: "Changed",
      visibility: "private",
    });
    expect(leave.status).to.equal(409);
    expect(leave.body.code).to.equal("owner_transfer_required");
    expect(leaveInput).to.deep.equal({ id: circleId, userId: ownerId });
  });

  it("validates both identifiers and maps remove-member authorization errors", async () => {
    let received: unknown;
    const targetUserId = "40000000-0000-4000-8000-000000000004";
    const service = {
      ...defaultService,
      removeMember: async (input: unknown) => {
        received = input;
        return { removed: true as const };
      },
    } as CircleService;
    const forbidden = {
      ...defaultService,
      removeMember: async () => {
        throw CircleErrors.cannotRemoveOwner();
      },
    } as CircleService;

    const invalidCircleId = await request(app(service)).delete(
      `/api/v1/circles/not-a-uuid/members/${targetUserId}`,
    );
    const invalidTargetId = await request(app(service)).delete(
      `/api/v1/circles/${circleId}/members/not-a-uuid`,
    );
    const removed = await request(app(service)).delete(
      `/api/v1/circles/${circleId}/members/${targetUserId}`,
    );
    const ownerBlocked = await request(app(forbidden)).delete(
      `/api/v1/circles/${circleId}/members/${targetUserId}`,
    );

    expect(invalidCircleId.status).to.equal(400);
    expect(invalidTargetId.status).to.equal(400);
    expect(removed.status).to.equal(200);
    expect(removed.body.message).to.deep.equal({ removed: true });
    expect(received).to.deep.equal({
      circleId,
      userId: ownerId,
      targetUserId,
    });
    expect(ownerBlocked.status).to.equal(403);
    expect(ownerBlocked.body.code).to.equal("owner_cannot_be_removed");
  });
});
