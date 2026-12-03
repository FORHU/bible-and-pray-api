import "../utils/node-buffer-compat";

import type { Role } from "@prisma/client";
import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import RoleRepo from "../repositories/role.repository";

type Middleware = (req: Request, res: Response, next: NextFunction) => void;

/** The signed-in user's id. Only call it behind `requireUser` (or after `optionalUser` set one). */
export const userIdOf = (req: Request) => req.user.sub as string;

/**
 * Authentication for actions a user owns. Unlike `sessionMiddleware`, the service-to-service
 * `scoped-auth` header is not accepted: these actions need to know who the user is, and the id
 * always comes from the verified token, never from the request body or query.
 */
export function createAuth({ rolesFor }: { rolesFor: (userId: string) => Promise<Role[]> }) {
  /** The token's user id; null when there is no Authorization header; "invalid" when it fails. */
  function verify(req: Request): string | null | "invalid" {
    const header = req.headers.authorization;
    if (!header) return null;
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) return "invalid";
    try {
      const payload = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET as string);
      const sub = typeof payload === "object" ? payload.sub : undefined;
      if (typeof sub !== "string" || !sub) return "invalid";
      req.user = payload;
      return sub;
    } catch {
      return "invalid";
    }
  }

  const requireUser: Middleware = (req, res, next) => {
    const result = verify(req);
    if (result === null) return void res.status(401).json({ message: "Unauthorized" });
    if (result === "invalid") return void res.status(401).json({ message: "Authorization token expired" });
    next();
  };

  /** Lets anonymous requests through; a token, if sent, must be valid. */
  const optionalUser: Middleware = (req, res, next) => {
    if (verify(req) === "invalid") return void res.status(401).json({ message: "Authorization token expired" });
    next();
  };

  /** After `requireUser`: the user must hold one of [allowed]. */
  const requireRole =
    (...allowed: Role[]): Middleware =>
    (req, res, next) => {
      rolesFor(userIdOf(req))
        .then(roles => {
          if (!roles.some(role => allowed.includes(role))) return void res.status(403).json({ message: "You do not have access to this." });
          next();
        })
        .catch(next);
    };

  return { requireUser, optionalUser, requireRole };
}

export type Auth = ReturnType<typeof createAuth>;

export const auth = createAuth({ rolesFor: userId => RoleRepo.rolesFor(userId) });
