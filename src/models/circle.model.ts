import type {
  CircleInviteType,
  CircleMembershipRole,
  CircleStatus,
  CircleVisibility,
} from "@prisma/client";

export const CIRCLE_NAME_MAX = 80;
export const CIRCLE_DESCRIPTION_MAX = 500;
export const CIRCLE_LANGUAGE_MAX = 60;
export const CIRCLE_COUNTRY_MAX = 100;
export const CIRCLE_PAGE_SIZE_MAX = 50;
export const CIRCLE_PAGE_SIZE_DEFAULT = 20;
export const CIRCLE_INVITE_MAX_USES = 10_000;
export const CIRCLE_INVITE_CODE_BYTES = 32;

export type CircleSummary = {
  id: string;
  name: string;
  description: string | null;
  visibility: CircleVisibility;
  status: CircleStatus;
  language: string | null;
  country: string | null;
  role: CircleMembershipRole | null;
  joined: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CirclePage = {
  items: CircleSummary[];
  total: number;
  page: number;
  pageSize: number;
};

export type CircleMember = {
  userId: string;
  displayName: string;
  role: CircleMembershipRole;
  joinedAt: string;
};

export type CircleMembersPage = {
  items: CircleMember[];
  page: number;
  pageSize: number;
  hasMore: boolean;
};

export type CircleJoinResult = {
  circle: CircleSummary;
  joined: boolean;
};

export type CircleInviteView = {
  id: string;
  code: string;
  type: CircleInviteType;
  expiresAt: string | null;
  maxUses: number | null;
};

export class CircleError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CircleError";
  }
}

export const CircleErrors = {
  notFound: () => new CircleError(404, "circle_not_found", "Circle not found."),
  inviteInvalid: () =>
    new CircleError(404, "invite_invalid", "This invitation code is invalid or unavailable."),
  forbidden: () =>
    new CircleError(403, "circle_forbidden", "You do not have permission to do that."),
  ownerCannotLeave: () =>
    new CircleError(409, "owner_transfer_required", "Transfer Circle ownership before leaving."),
  removedMember: () =>
    new CircleError(409, "membership_removed", "You cannot rejoin this Circle."),
  updateUnavailable: () =>
    new CircleError(409, "circle_unavailable", "This Circle cannot be changed right now."),
  cannotRemoveOwner: () =>
    new CircleError(403, "owner_cannot_be_removed", "The Circle owner cannot be removed."),
};

