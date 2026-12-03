import { expect } from "chai";
import express from "express";
import { describe, it } from "mocha";
import request from "supertest";
import AuthCtrl from "../src/controllers/auth.controller";
import { InvalidCredentialsError, InvalidRefreshTokenError } from "../src/models/auth.model";
import { EmailAlreadyRegisteredError, UserNotFoundError } from "../src/models/user.model";
import AuthSvc from "../src/services/auth.service";
import UserSvc from "../src/services/user.service";

const validUser = {
  id: "7d444840-9dc0-11d1-b245-5ffdce74fad2",
  email: "jane@example.com",
  passwordHash: "hashed",
  displayName: "Jane",
  city: null,
  country: null,
  churchId: null,
  church: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const tokenPair = { accessToken: "access-token", refreshToken: "refresh-token" };

const createApp = () => {
  const app = express();
  app.use(express.json());
  app.post("/auth/signup", AuthCtrl.signup);
  app.post("/auth/login", AuthCtrl.login);
  app.post("/auth/refresh", AuthCtrl.refresh);
  app.post("/auth/logout", AuthCtrl.logout);
  app.get("/auth/me", (req: any, _res, next) => {
    req.user = { sub: validUser.id };
    next();
  }, AuthCtrl.me);
  app.patch("/auth/me", (req: any, _res, next) => {
    req.user = { sub: validUser.id };
    next();
  }, AuthCtrl.updateMe);
  return app;
};

describe("Auth controller", () => {
  describe("signup", () => {
    it("creates an account and returns a token pair without the password hash", async () => {
      const originalSignup = AuthSvc.signup;
      let received: unknown;
      AuthSvc.signup = async (input) => {
        received = input;
        return { ...tokenPair, user: validUser };
      };

      try {
        const response = await request(createApp())
          .post("/auth/signup")
          .send({ email: "Jane@Example.com", password: "password123", displayName: "Jane" });

        expect(response.status).to.equal(201);
        expect(received).to.deep.equal({ email: "jane@example.com", password: "password123", displayName: "Jane" });
        expect(response.body.message.accessToken).to.equal(tokenPair.accessToken);
        expect(response.body.message.refreshToken).to.equal(tokenPair.refreshToken);
        expect(response.body.message.user).to.not.have.property("passwordHash");
      } finally {
        AuthSvc.signup = originalSignup;
      }
    });

    it("returns 409 for an email that is already registered", async () => {
      const originalSignup = AuthSvc.signup;
      AuthSvc.signup = async () => {
        throw new EmailAlreadyRegisteredError();
      };

      try {
        const response = await request(createApp()).post("/auth/signup").send({ email: "jane@example.com", password: "password123" });

        expect(response.status).to.equal(409);
        expect(response.body.message).to.equal("Email is already registered.");
      } finally {
        AuthSvc.signup = originalSignup;
      }
    });

    it("returns 400 before calling the service when the password is too short", async () => {
      const originalSignup = AuthSvc.signup;
      let called = false;
      AuthSvc.signup = async () => {
        called = true;
        return { ...tokenPair, user: validUser };
      };

      try {
        const response = await request(createApp()).post("/auth/signup").send({ email: "jane@example.com", password: "short" });

        expect(response.status).to.equal(400);
        expect(called).to.equal(false);
      } finally {
        AuthSvc.signup = originalSignup;
      }
    });
  });

  describe("login", () => {
    it("returns a token pair on success", async () => {
      const originalLogin = AuthSvc.login;
      AuthSvc.login = async () => ({ ...tokenPair, user: validUser });

      try {
        const response = await request(createApp()).post("/auth/login").send({ email: "jane@example.com", password: "password123" });

        expect(response.status).to.equal(200);
        expect(response.body.message.accessToken).to.equal(tokenPair.accessToken);
      } finally {
        AuthSvc.login = originalLogin;
      }
    });

    it("returns 401 for a wrong password without revealing which field was wrong", async () => {
      const originalLogin = AuthSvc.login;
      AuthSvc.login = async () => {
        throw new InvalidCredentialsError();
      };

      try {
        const response = await request(createApp()).post("/auth/login").send({ email: "jane@example.com", password: "wrong-password" });

        expect(response.status).to.equal(401);
        expect(response.body.message).to.equal("Invalid email or password.");
      } finally {
        AuthSvc.login = originalLogin;
      }
    });

    it("returns 400 for a missing password", async () => {
      const response = await request(createApp()).post("/auth/login").send({ email: "jane@example.com" });
      expect(response.status).to.equal(400);
    });
  });

  describe("refresh", () => {
    it("returns a new token pair for a valid refresh token", async () => {
      const originalRefresh = AuthSvc.refresh;
      let received: unknown;
      AuthSvc.refresh = async (token) => {
        received = token;
        return { accessToken: "new-access-token", refreshToken: "new-refresh-token" };
      };

      try {
        const response = await request(createApp()).post("/auth/refresh").send({ refreshToken: "old-refresh-token" });

        expect(response.status).to.equal(200);
        expect(received).to.equal("old-refresh-token");
        expect(response.body.message.accessToken).to.equal("new-access-token");
      } finally {
        AuthSvc.refresh = originalRefresh;
      }
    });

    it("returns 401 for an invalid or expired refresh token", async () => {
      const originalRefresh = AuthSvc.refresh;
      AuthSvc.refresh = async () => {
        throw new InvalidRefreshTokenError();
      };

      try {
        const response = await request(createApp()).post("/auth/refresh").send({ refreshToken: "stale-token" });

        expect(response.status).to.equal(401);
        expect(response.body.message).to.equal("Invalid or expired refresh token.");
      } finally {
        AuthSvc.refresh = originalRefresh;
      }
    });
  });

  describe("logout", () => {
    it("returns 200 once the refresh token is revoked", async () => {
      const originalLogout = AuthSvc.logout;
      AuthSvc.logout = async () => "Successfully logged out.";

      try {
        const response = await request(createApp()).post("/auth/logout").send({ refreshToken: "some-token" });

        expect(response.status).to.equal(200);
      } finally {
        AuthSvc.logout = originalLogout;
      }
    });
  });

  describe("me", () => {
    it("returns the signed-in user and their staff roles, without the password hash", async () => {
      const originalFindById = UserSvc.findById;
      const originalRolesFor = UserSvc.rolesFor;
      UserSvc.findById = (async () => validUser) as any;
      UserSvc.rolesFor = (async () => ["moderator"]) as any;

      try {
        const response = await request(createApp()).get("/auth/me");

        expect(response.status).to.equal(200);
        expect(response.body.message.email).to.equal(validUser.email);
        expect(response.body.message.roles).to.deep.equal(["moderator"]);
        expect(response.body.message).to.not.have.property("passwordHash");
      } finally {
        UserSvc.findById = originalFindById;
        UserSvc.rolesFor = originalRolesFor;
      }
    });

    it("returns 404 when the user no longer exists", async () => {
      const originalFindById = UserSvc.findById;
      UserSvc.findById = (async () => null) as any;

      try {
        const response = await request(createApp()).get("/auth/me");
        expect(response.status).to.equal(404);
      } finally {
        UserSvc.findById = originalFindById;
      }
    });
  });

  describe("updateMe", () => {
    it("updates the profile and returns it without the password hash", async () => {
      const originalUpdateProfile = UserSvc.updateProfile;
      let received: unknown;
      UserSvc.updateProfile = (async (_id: string, input: unknown) => {
        received = input;
        return { ...validUser, displayName: "Jane Updated", city: "Davao", country: "Philippines", church: { id: "c1", name: "Davao Victory Church" } };
      }) as any;

      try {
        const response = await request(createApp())
          .patch("/auth/me")
          .send({ displayName: "Jane Updated", city: "Davao", country: "Philippines", church: "Davao Victory Church" });

        expect(response.status).to.equal(200);
        expect(received).to.deep.equal({
          displayName: "Jane Updated",
          city: "Davao",
          country: "Philippines",
          churchName: "Davao Victory Church",
        });
        expect(response.body.message.displayName).to.equal("Jane Updated");
        expect(response.body.message.church.name).to.equal("Davao Victory Church");
        expect(response.body.message).to.not.have.property("passwordHash");
      } finally {
        UserSvc.updateProfile = originalUpdateProfile;
      }
    });

    it("returns 400 for an empty body", async () => {
      const response = await request(createApp()).patch("/auth/me").send({});
      expect(response.status).to.equal(400);
    });

    it("returns 404 when the user no longer exists", async () => {
      const originalUpdateProfile = UserSvc.updateProfile;
      UserSvc.updateProfile = async () => {
        throw new UserNotFoundError();
      };

      try {
        const response = await request(createApp()).patch("/auth/me").send({ displayName: "Ghost" });
        expect(response.status).to.equal(404);
      } finally {
        UserSvc.updateProfile = originalUpdateProfile;
      }
    });
  });
});
