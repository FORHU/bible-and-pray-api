import crypto from "crypto";
import { after, before, describe, it } from "mocha";
import { expect } from "chai";
import request from "supertest";
import app from "../src/app";
import { DATABASE_URL } from "../src/config";
import { connectToDatabase, disconnectFromDatabase, getPrisma } from "../src/utils/prisma";
import {
  assertDisposableTestDatabase,
  parseDatabaseUrl,
  sameDatabase,
  testDatabaseDecision,
  UnsafeTestDatabaseError,
} from "./helpers/test-database";

/**
 * Unlike the other database-backed suites this one drives the real app, so it cannot be handed its
 * own client: it uses whichever database src/config resolved. It therefore runs only when a
 * disposable test database is configured *and* the app is actually pointed at it (test/setup.ts).
 */
const suite = testDatabaseDecision.mode === "run" ? describe : describe.skip;

suite("Auth API integration", () => {
  const email = `auth-integration-${crypto.randomUUID()}@example.com`;
  const password = "password123";
  let databaseConnected = false;

  before(async function () {
    this.timeout(10_000);
    // The app's own URL must be the disposable test database, never the development one. Checked
    // before connecting, so a run outside `yarn test` stops here instead of writing to the
    // DATABASE_URL in .env.
    const target = assertDisposableTestDatabase();
    const appTarget = parseDatabaseUrl(DATABASE_URL, "DATABASE_URL");
    if (!sameDatabase(appTarget, target)) {
      throw new UnsafeTestDatabaseError(
        `The app under test would connect to "${appTarget.database}" on ${appTarget.host}:${appTarget.port}, not ` +
          `the test database "${target.database}". Run this suite through "yarn test" so test/setup.ts can point ` +
          "DATABASE_URL at TEST_DATABASE_URL.",
      );
    }
    await connectToDatabase();
    databaseConnected = true;
    await getPrisma().user.deleteMany({ where: { email } });
  });

  after(async function () {
    this.timeout(10_000);
    if (!databaseConnected) return;

    try {
      await getPrisma().user.deleteMany({ where: { email } });
    } finally {
      await disconnectFromDatabase();
    }
  });

  it("signs up, logs in, rotates a refresh token, and logs out against PostgreSQL", async function () {
    this.timeout(10_000);
    const signup = await request(app).post("/api/v1/auth/signup").send({ email, password, displayName: "Integration User" });

    expect(signup.status).to.equal(201);
    expect(signup.body.message.user.email).to.equal(email);
    expect(signup.body.message.user).to.not.have.property("passwordHash");
    expect(signup.body.message.accessToken).to.be.a("string").and.not.equal("");
    expect(signup.body.message.refreshToken).to.be.a("string").and.not.equal("");

    const login = await request(app).post("/api/v1/auth/login").send({ email, password });

    expect(login.status).to.equal(200);
    expect(login.body.message.accessToken).to.be.a("string").and.not.equal("");
    expect(login.body.message.refreshToken).to.be.a("string").and.not.equal("");

    const refresh = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: login.body.message.refreshToken });

    expect(refresh.status).to.equal(200);
    expect(refresh.body.message.accessToken).to.be.a("string").and.not.equal("");
    expect(refresh.body.message.refreshToken).to.be.a("string").and.not.equal(login.body.message.refreshToken);

    const logout = await request(app).post("/api/v1/auth/logout").send({ refreshToken: refresh.body.message.refreshToken });

    expect(logout.status).to.equal(200);
    expect(logout.body.message).to.equal("Successfully logged out.");

    const replay = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: refresh.body.message.refreshToken });

    expect(replay.status).to.equal(401);
    expect(replay.body.message).to.equal("Invalid or expired refresh token.");
  });
});
