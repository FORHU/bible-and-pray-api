import "../utils/node-buffer-compat";

import bcrypt from "bcrypt";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { ACCESS_TOKEN_EXPIRY, ACCESS_TOKEN_SECRET, REFRESH_TOKEN_EXPIRY, REFRESH_TOKEN_SECRET } from "../config";
import { InvalidCredentialsError, InvalidRefreshTokenError, TTokenPair } from "../models/auth.model";
import { EmailAlreadyRegisteredError } from "../models/user.model";
import RefreshTokenRepo from "../repositories/refresh-token.repository";
import UserRepo from "../repositories/user.repository";
import { parseDurationToMs } from "../utils/duration.util";

const BCRYPT_COST = 12;
const REFRESH_TOKEN_BYTES = 48;

export default class AuthSvc {
  static async signup(input: { email: string; password: string; displayName?: string }) {
    const existing = await UserRepo.findByEmail(input.email);
    if (existing) throw new EmailAlreadyRegisteredError();

    const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
    const user = await UserRepo.create({ email: input.email, passwordHash, displayName: input.displayName });

    return { ...(await AuthSvc.issueTokenPair(user.id)), user };
  }

  static async login(input: { email: string; password: string }) {
    const user = await UserRepo.findByEmail(input.email);
    if (!user) throw new InvalidCredentialsError();

    const matches = await bcrypt.compare(input.password, user.passwordHash);
    if (!matches) throw new InvalidCredentialsError();

    return { ...(await AuthSvc.issueTokenPair(user.id)), user };
  }

  static async refresh(refreshToken: string): Promise<TTokenPair> {
    const tokenHash = AuthSvc.hashRefreshToken(refreshToken);
    const record = await RefreshTokenRepo.findByTokenHash(tokenHash);

    if (!record || record.revokedAt || record.expiresAt < new Date()) {
      throw new InvalidRefreshTokenError();
    }

    // Rotation: the presented token is single-use. A later replay of this
    // same token is then a detectable sign of theft, not a valid refresh.
    await RefreshTokenRepo.revoke(record.id);

    return AuthSvc.issueTokenPair(record.userId);
  }

  static async logout(refreshToken: string) {
    const tokenHash = AuthSvc.hashRefreshToken(refreshToken);
    const record = await RefreshTokenRepo.findByTokenHash(tokenHash);

    if (record && !record.revokedAt) {
      await RefreshTokenRepo.revoke(record.id);
    }

    return "Successfully logged out.";
  }

  /**
   * HMAC, not bcrypt: a 48-byte random token has no brute-forcing problem
   * the way a human password does, so a fast keyed hash is the right tool
   * here and gives REFRESH_TOKEN_SECRET an actual job.
   */
  private static hashRefreshToken(token: string) {
    return crypto.createHmac("sha256", REFRESH_TOKEN_SECRET).update(token).digest("hex");
  }

  private static async issueTokenPair(userId: string): Promise<TTokenPair> {
    const accessToken = jwt.sign({ sub: userId }, ACCESS_TOKEN_SECRET, { expiresIn: ACCESS_TOKEN_EXPIRY });

    const refreshToken = crypto.randomBytes(REFRESH_TOKEN_BYTES).toString("hex");
    const tokenHash = AuthSvc.hashRefreshToken(refreshToken);
    const expiresAt = new Date(Date.now() + parseDurationToMs(REFRESH_TOKEN_EXPIRY));
    await RefreshTokenRepo.create({ userId, tokenHash, expiresAt });

    return { accessToken, refreshToken };
  }
}
