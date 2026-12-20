import "../utils/node-buffer-compat";

import type { Role } from "@prisma/client";
import type { Request } from "express";
import jwt from "jsonwebtoken";
import RoleRepo from "../repositories/role.repository";

/** The roles that may list and read draft translations. */
export const DRAFT_READER_ROLES: readonly Role[] = ["admin", "moderator"];

/** Whether the request comes from someone who may see draft translations. */
export type CanSeeDrafts = (req: Request) => Promise<boolean>;

/**
 * Lenient on purpose: the scripture routes are public, so a missing, malformed or expired token
 * is never an error here; it only means "not staff", and the request carries on as a reader's.
 */
export function createDraftAccess(rolesFor: (userId: string) => Promise<Role[]>): CanSeeDrafts {
  return async req => {
    const [scheme, token] = (req.headers.authorization ?? "").split(" ");
    if (scheme !== "Bearer" || !token) return false;
    let sub: unknown;
    try {
      const payload = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET as string);
      sub = typeof payload === "object" ? payload.sub : undefined;
    } catch {
      return false;
    }
    if (typeof sub !== "string" || !sub) return false;
    const roles = await rolesFor(sub);
    return roles.some(role => DRAFT_READER_ROLES.includes(role));
  };
}

export const canSeeDrafts = createDraftAccess(userId => RoleRepo.rolesFor(userId));
