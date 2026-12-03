import express from "express";
import jwt from "jsonwebtoken";
import { expect } from "chai";
import { describe, it } from "mocha";
import request from "supertest";
import { ACCESS_TOKEN_SECRET } from "../src/config";
import sessionMiddleware from "../src/middleware/valid-session.middleware";

const createApp = () => {
  const app = express();
  app.get("/protected", sessionMiddleware, (req, res) => {
    res.json({ sub: req.user.sub });
  });
  return app;
};

describe("sessionMiddleware", () => {
  it("accepts a valid JWT and exposes its subject to the protected handler", async () => {
    const token = jwt.sign({ sub: "7d444840-9dc0-11d1-b245-5ffdce74fad2" }, ACCESS_TOKEN_SECRET, { expiresIn: "15m" });

    const response = await request(createApp()).get("/protected").set("Authorization", `Bearer ${token}`);

    expect(response.status).to.equal(200);
    expect(response.body.sub).to.equal("7d444840-9dc0-11d1-b245-5ffdce74fad2");
  });

  it("rejects a request without a bearer token", async () => {
    const response = await request(createApp()).get("/protected");

    expect(response.status).to.equal(401);
    expect(response.body.message).to.equal("Unauthorized");
  });

  it("rejects an expired JWT", async () => {
    const token = jwt.sign({ sub: "7d444840-9dc0-11d1-b245-5ffdce74fad2" }, ACCESS_TOKEN_SECRET, { expiresIn: -1 });

    const response = await request(createApp()).get("/protected").set("Authorization", `Bearer ${token}`);

    expect(response.status).to.equal(401);
    expect(response.body.message).to.equal("Authorization token expired");
  });
});
