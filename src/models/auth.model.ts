import type { RefreshToken } from "@prisma/client";

/**
 * Covers both "no such email" and "wrong password" on login, deliberately —
 * the controller must never let a 401 reveal which one failed.
 */
export class InvalidCredentialsError extends Error {
  constructor() {
    super("Invalid email or password.");
  }
}

export class InvalidRefreshTokenError extends Error {
  constructor() {
    super("Invalid or expired refresh token.");
  }
}

export type TRefreshToken = RefreshToken;

export type TAccessTokenPayload = {
  sub: string;
};

export type TTokenPair = {
  accessToken: string;
  refreshToken: string;
};
