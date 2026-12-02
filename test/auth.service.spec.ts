import { expect } from "chai";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, it } from "mocha";
import { ACCESS_TOKEN_SECRET } from "../src/config";
import { InvalidCredentialsError, InvalidRefreshTokenError } from "../src/models/auth.model";
import { EmailAlreadyRegisteredError } from "../src/models/user.model";
import RefreshTokenRepo from "../src/repositories/refresh-token.repository";
import UserRepo from "../src/repositories/user.repository";
import AuthSvc from "../src/services/auth.service";

/** An in-memory stand-in for the Postgres-backed repositories, so these tests exercise the real
 * hashing, signing and rotation logic in AuthSvc without needing a database. */
type FakeUserRow = { id: string; email: string; passwordHash: string; displayName?: string };
type FakeRefreshRow = { id: string; userId: string; tokenHash: string; expiresAt: Date; revokedAt: Date | null };

describe("AuthSvc", () => {
  let users: FakeUserRow[];
  let refreshTokens: FakeRefreshRow[];
  let originals: Record<string, unknown>;

  beforeEach(() => {
    users = [];
    refreshTokens = [];

    originals = {
      findByEmail: UserRepo.findByEmail,
      findById: UserRepo.findById,
      create: UserRepo.create,
      rtCreate: RefreshTokenRepo.create,
      rtFindByTokenHash: RefreshTokenRepo.findByTokenHash,
      rtRevoke: RefreshTokenRepo.revoke,
    };

    UserRepo.findByEmail = ((email: string) => Promise.resolve(users.find((u) => u.email === email) ?? null)) as any;
    UserRepo.findById = ((id: string) => Promise.resolve(users.find((u) => u.id === id) ?? null)) as any;
    UserRepo.create = (async (input: any) => {
      if (users.some((u) => u.email === input.email)) throw new EmailAlreadyRegisteredError();
      const user: FakeUserRow = { id: crypto.randomUUID(), email: input.email, passwordHash: input.passwordHash, displayName: input.displayName };
      users.push(user);
      return user;
    }) as any;

    RefreshTokenRepo.create = (async (input: any) => {
      const row: FakeRefreshRow = { id: crypto.randomUUID(), userId: input.userId, tokenHash: input.tokenHash, expiresAt: input.expiresAt, revokedAt: null };
      refreshTokens.push(row);
      return row;
    }) as any;
    RefreshTokenRepo.findByTokenHash = ((tokenHash: string) => Promise.resolve(refreshTokens.find((r) => r.tokenHash === tokenHash) ?? null)) as any;
    RefreshTokenRepo.revoke = (async (id: string) => {
      const row = refreshTokens.find((r) => r.id === id);
      if (row) row.revokedAt = new Date();
      return row;
    }) as any;
  });

  afterEach(() => {
    UserRepo.findByEmail = originals.findByEmail as any;
    UserRepo.findById = originals.findById as any;
    UserRepo.create = originals.create as any;
    RefreshTokenRepo.create = originals.rtCreate as any;
    RefreshTokenRepo.findByTokenHash = originals.rtFindByTokenHash as any;
    RefreshTokenRepo.revoke = originals.rtRevoke as any;
  });

  describe("signup", () => {
    it("hashes the password and issues a valid access token", async () => {
      const { accessToken, refreshToken, user } = await AuthSvc.signup({ email: "jane@example.com", password: "password123" });

      expect(users).to.have.length(1);
      expect(users[0].passwordHash).to.not.equal("password123");

      const payload = jwt.verify(accessToken, ACCESS_TOKEN_SECRET) as { sub: string };
      expect(payload.sub).to.equal(user.id);
      expect(refreshToken).to.be.a("string").with.length.greaterThan(0);
      expect(refreshTokens).to.have.length(1);
    });

    it("rejects a duplicate email", async () => {
      await AuthSvc.signup({ email: "jane@example.com", password: "password123" });
      let error: unknown;
      try {
        await AuthSvc.signup({ email: "jane@example.com", password: "password456" });
      } catch (e) {
        error = e;
      }
      expect(error).to.be.instanceOf(EmailAlreadyRegisteredError);
    });
  });

  describe("login", () => {
    it("succeeds with the right password", async () => {
      await AuthSvc.signup({ email: "jane@example.com", password: "password123" });
      const { user } = await AuthSvc.login({ email: "jane@example.com", password: "password123" });
      expect(user.email).to.equal("jane@example.com");
    });

    it("rejects the wrong password", async () => {
      await AuthSvc.signup({ email: "jane@example.com", password: "password123" });
      let error: unknown;
      try {
        await AuthSvc.login({ email: "jane@example.com", password: "wrong-password" });
      } catch (e) {
        error = e;
      }
      expect(error).to.be.instanceOf(InvalidCredentialsError);
    });

    it("rejects an unknown email with the same error as a wrong password", async () => {
      let error: unknown;
      try {
        await AuthSvc.login({ email: "nobody@example.com", password: "password123" });
      } catch (e) {
        error = e;
      }
      expect(error).to.be.instanceOf(InvalidCredentialsError);
    });
  });

  describe("refresh", () => {
    it("rotates the token: the old one stops working and a new one works", async () => {
      const { refreshToken } = await AuthSvc.signup({ email: "jane@example.com", password: "password123" });

      const second = await AuthSvc.refresh(refreshToken);
      expect(second.refreshToken).to.not.equal(refreshToken);

      let reuseError: unknown;
      try {
        await AuthSvc.refresh(refreshToken);
      } catch (e) {
        reuseError = e;
      }
      expect(reuseError).to.be.instanceOf(InvalidRefreshTokenError);

      const third = await AuthSvc.refresh(second.refreshToken);
      expect(third.accessToken).to.be.a("string");
    });

    it("rejects an expired token", async () => {
      const { refreshToken } = await AuthSvc.signup({ email: "jane@example.com", password: "password123" });
      refreshTokens[0].expiresAt = new Date(Date.now() - 1000);

      let error: unknown;
      try {
        await AuthSvc.refresh(refreshToken);
      } catch (e) {
        error = e;
      }
      expect(error).to.be.instanceOf(InvalidRefreshTokenError);
    });

    it("rejects an unknown token", async () => {
      let error: unknown;
      try {
        await AuthSvc.refresh("not-a-real-token");
      } catch (e) {
        error = e;
      }
      expect(error).to.be.instanceOf(InvalidRefreshTokenError);
    });
  });

  describe("logout", () => {
    it("revokes the token so a later refresh attempt fails", async () => {
      const { refreshToken } = await AuthSvc.signup({ email: "jane@example.com", password: "password123" });

      await AuthSvc.logout(refreshToken);

      let error: unknown;
      try {
        await AuthSvc.refresh(refreshToken);
      } catch (e) {
        error = e;
      }
      expect(error).to.be.instanceOf(InvalidRefreshTokenError);
    });

    it("does not throw for an already-unknown token", async () => {
      await AuthSvc.logout("not-a-real-token");
    });
  });
});
