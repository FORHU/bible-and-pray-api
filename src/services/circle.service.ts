import { createHash, randomBytes } from "crypto";
import {
  CircleInviteType,
  CircleMembershipRole,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import {
  CIRCLE_INVITE_CODE_BYTES,
  CircleErrors,
  CircleInviteView,
  CircleJoinResult,
  CircleMember,
  CircleMembersPage,
  CirclePage,
  CircleSummary,
} from "../models/circle.model";
import { circleRepository } from "../repositories/circle.repository";
import { getPrisma } from "../utils/prisma";

type Deps = {
  db: () => PrismaClient;
  now?: () => Date;
  newCode?: () => string;
};

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

const hashCode = (code: string) =>
  createHash("sha256").update(code, "utf8").digest("hex");

const generatedCode = () =>
  randomBytes(CIRCLE_INVITE_CODE_BYTES).toString("base64url");

export function createCircleService({
  db,
  now = () => new Date(),
  newCode = generatedCode,
}: Deps) {
  const repo = () => circleRepository(db());

  const summary = (
    circle: {
      id: string;
      name: string;
      description: string | null;
      visibility: "public" | "private";
      status: "active" | "archived" | "suspended";
      language: string | null;
      country: string | null;
      createdAt: Date;
      updatedAt: Date;
    },
    role: CircleMembershipRole | null,
  ): CircleSummary => ({
    id: circle.id,
    name: circle.name,
    description: circle.description,
    visibility: circle.visibility,
    status: circle.status,
    language: circle.language,
    country: circle.country,
    role,
    joined: role !== null,
    createdAt: circle.createdAt.toISOString(),
    updatedAt: circle.updatedAt.toISOString(),
  });

  async function readable(id: string, userId: string) {
    const circle = await repo().findCircle(id);
    if (!circle || circle.status === "suspended") throw CircleErrors.notFound();
    const membership = await repo().findMembership(id, userId);
    const isMember = membership?.status === "active";
    if (
      (circle.visibility === "private" || circle.status === "archived") &&
      !isMember
    ) {
      throw CircleErrors.notFound();
    }
    return { circle, membership: isMember ? membership : null };
  }

  async function manager(
    id: string,
    userId: string,
    options: { privateNotFound?: boolean } = {},
  ) {
    const circle = await repo().findCircle(id);
    if (!circle) throw CircleErrors.notFound();
    const membership = await repo().findMembership(id, userId);
    if (membership?.status !== "active") {
      if (options.privateNotFound && circle.visibility === "private") {
        throw CircleErrors.notFound();
      }
      throw CircleErrors.forbidden();
    }
    if (circle.status !== "active") throw CircleErrors.updateUnavailable();
    if (membership.role !== "owner" && membership.role !== "admin") {
      throw CircleErrors.forbidden();
    }
    return { circle, membership };
  }

  async function joinedResult(
    circleId: string,
    userId: string,
    joined: boolean,
    roleOverride?: CircleMembershipRole,
  ): Promise<CircleJoinResult> {
    const circle = await repo().findCircle(circleId);
    const membership = await repo().findMembership(circleId, userId);
    if (!circle || membership?.status !== "active") throw CircleErrors.notFound();
    return {
      circle: summary(circle, roleOverride ?? membership.role),
      joined,
    };
  }

  return {
    async list(input: {
      userId: string;
      page: number;
      pageSize: number;
    }): Promise<CirclePage> {
      const result = await repo().listForUser(
        input.userId,
        input.page,
        input.pageSize,
      );
      return {
        items: result.items.map((membership) =>
          summary(membership.circle, membership.role),
        ),
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
      };
    },

    async discover(input: {
      userId: string;
      q?: string;
      page: number;
      pageSize: number;
    }): Promise<CirclePage> {
      const result = await repo().discover(input);
      return {
        items: result.circles.map((circle) =>
          summary(
            circle,
            result.membershipsByCircle.get(circle.id) ?? null,
          ),
        ),
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
      };
    },

    async create(input: {
      ownerId: string;
      name: string;
      description?: string | null;
      visibility: "public" | "private";
      language?: string | null;
      country?: string | null;
    }): Promise<CircleSummary> {
      const circle = await db().$transaction(async (tx) => {
        const transactionRepo = circleRepository(tx);
        const created = await transactionRepo.createCircle({
          ownerId: input.ownerId,
          name: input.name,
          description: input.description?.trim() || null,
          visibility: input.visibility,
          language: input.language?.trim() || null,
          country: input.country?.trim() || null,
        });
        await transactionRepo.createOwnerMembership(created.id, input.ownerId, now());
        return created;
      });
      return summary(circle, "owner");
    },

    async detail(id: string, userId: string): Promise<CircleSummary> {
      const result = await readable(id, userId);
      return summary(result.circle, result.membership?.role ?? null);
    },

    async joinPublic(
      id: string,
      userId: string,
    ): Promise<CircleJoinResult> {
      try {
        const joined = await db().$transaction(async (tx) => {
          const transactionRepo = circleRepository(tx);
          const circle = await transactionRepo.findCircle(id);
          if (
            !circle ||
            circle.status !== "active" ||
            circle.visibility !== "public"
          ) {
            throw CircleErrors.notFound();
          }
          const existing = await transactionRepo.findMembership(id, userId);
          if (existing?.status === "active") {
            return { circle, joined: false, role: existing.role };
          }
          if (existing?.status === "removed") {
            throw CircleErrors.removedMember();
          }
          if (existing) {
            const rejoined = await transactionRepo.reactivateMembership(
              existing.id,
              now(),
            );
            return { circle, joined: true, role: rejoined.role };
          }
          const membership = await transactionRepo.createMembership({
            circleId: id,
            userId,
            role: "member",
            joinedAt: now(),
          });
          return { circle, joined: true, role: membership.role };
        });
        return {
          circle: summary(joined.circle, joined.role),
          joined: joined.joined,
        };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // A concurrent public join created the unique membership first. Treat that retry as an
        // idempotent join, while retaining the unique database constraint as the authority.
        return joinedResult(id, userId, false);
      }
    },

    async redeemInvite(input: {
      userId: string;
      code: string;
    }): Promise<CircleJoinResult> {
      const code = input.code.trim();
      if (!code) throw CircleErrors.inviteInvalid();
      const codeHash = hashCode(code);
      try {
        const result = await db().$transaction(async (tx) => {
          const transactionRepo = circleRepository(tx);
          const invite = await transactionRepo.findInviteByHash(codeHash);
          const at = now();
          if (
            !invite ||
            invite.revokedAt ||
            (invite.expiresAt !== null && invite.expiresAt <= at) ||
            (invite.maxUses !== null && invite.useCount >= invite.maxUses) ||
            (invite.type === "single_use" && invite.useCount >= 1) ||
            invite.circle.status !== "active" ||
            invite.circle.visibility !== "private"
          ) {
            throw CircleErrors.inviteInvalid();
          }

          const existing = await transactionRepo.findMembership(
            invite.circleId,
            input.userId,
          );
          if (existing?.status === "active") {
            return {
              circle: invite.circle,
              role: existing.role,
              joined: false,
            };
          }
          if (existing?.status === "removed") {
            throw CircleErrors.inviteInvalid();
          }

          const consumed = await transactionRepo.consumeInvite({
            id: invite.id,
            type: invite.type,
            maxUses: invite.maxUses,
            now: at,
          });
          if (consumed.count !== 1) {
            // A parallel redemption by the same account may have completed while this transaction
            // waited on the invitation row. Keep retries idempotent without consuming another use.
            const racedMembership = await transactionRepo.findMembership(
              invite.circleId,
              input.userId,
            );
            if (racedMembership?.status === "active") {
              return {
                circle: invite.circle,
                role: racedMembership.role,
                joined: false,
              };
            }
            throw CircleErrors.inviteInvalid();
          }

          const membership = existing
            ? await transactionRepo.reactivateMembership(existing.id, at)
            : await transactionRepo.createMembership({
                circleId: invite.circleId,
                userId: input.userId,
                role: "member",
                joinedAt: at,
              });
          return {
            circle: invite.circle,
            role: membership.role,
            joined: true,
          };
        });
        return {
          circle: summary(result.circle, result.role),
          joined: result.joined,
        };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // A repeated request from the same account can race the first redemption. The unique
        // membership row proves the account is already in this Circle; no second invite use was
        // committed because the failed transaction rolled back.
        const invite = await repo().findInviteByHash(codeHash);
        if (invite) {
          const membership = await repo().findMembership(
            invite.circleId,
            input.userId,
          );
          if (membership?.status === "active") {
            return joinedResult(invite.circleId, input.userId, false);
          }
        }
        throw error;
      }
    },

    async createInvite(input: {
      circleId: string;
      userId: string;
      type: CircleInviteType;
      expiresAt?: Date | null;
      maxUses?: number | null;
      rotate?: boolean;
    }): Promise<CircleInviteView> {
      const code = newCode();
      const codeHash = hashCode(code);
      const at = now();
      const invite = await db().$transaction(async (tx) => {
        const transactionRepo = circleRepository(tx);
        const circle = await transactionRepo.findCircle(input.circleId);
        if (!circle) throw CircleErrors.notFound();
        const membership = await transactionRepo.findMembership(
          input.circleId,
          input.userId,
        );
        if (
          circle.visibility === "private" &&
          membership?.status !== "active"
        ) {
          throw CircleErrors.notFound();
        }
        if (circle.status !== "active") throw CircleErrors.updateUnavailable();
        if (circle.visibility !== "private") {
          throw CircleErrors.updateUnavailable();
        }
        if (
          membership?.status !== "active" ||
          (membership.role !== "owner" && membership.role !== "admin")
        ) {
          throw CircleErrors.forbidden();
        }
        const expiresAt = input.expiresAt ?? null;
        if (expiresAt && expiresAt <= at) throw CircleErrors.inviteInvalid();
        const maxUses = input.maxUses ?? null;
        if (
          maxUses !== null &&
          (!Number.isInteger(maxUses) || maxUses < 1)
        ) {
          throw CircleErrors.inviteInvalid();
        }
        if (
          input.type === "single_use" &&
          maxUses !== null &&
          maxUses !== 1
        ) {
          throw CircleErrors.inviteInvalid();
        }
        if (input.rotate) {
          await transactionRepo.revokeInvites(input.circleId, at);
        }
        return transactionRepo.createInvite({
          circleId: input.circleId,
          codeHash,
          type: input.type,
          expiresAt,
          maxUses,
          createdByUserId: input.userId,
        });
      });
      return {
        id: invite.id,
        code,
        type: invite.type,
        expiresAt: invite.expiresAt?.toISOString() ?? null,
        maxUses: invite.maxUses,
      };
    },

    async revokeInvite(input: {
      circleId: string;
      inviteId: string;
      userId: string;
    }): Promise<{ revoked: true }> {
      const circle = await repo().findCircle(input.circleId);
      if (!circle) throw CircleErrors.notFound();
      const membership = await repo().findMembership(
        input.circleId,
        input.userId,
      );
      if (
        circle.visibility === "private" &&
        membership?.status !== "active"
      ) {
        throw CircleErrors.notFound();
      }
      if (circle.status !== "active") throw CircleErrors.updateUnavailable();
      if (circle.visibility !== "private") {
        throw CircleErrors.updateUnavailable();
      }
      if (
        membership?.status !== "active" ||
        (membership.role !== "owner" && membership.role !== "admin")
      ) {
        throw CircleErrors.forbidden();
      }
      const result = await repo().revokeInvite(
        input.circleId,
        input.inviteId,
        now(),
      );
      if (result.count !== 1) throw CircleErrors.inviteInvalid();
      return { revoked: true };
    },

    async leave(id: string, userId: string): Promise<{ left: true }> {
      const circle = await repo().findCircle(id);
      const membership = await repo().findMembership(id, userId);
      if (!circle || membership?.status !== "active") {
        throw CircleErrors.notFound();
      }
      if (circle.ownerId === userId || membership.role === "owner") {
        throw CircleErrors.ownerCannotLeave();
      }
      await repo().leaveMembership(membership.id, now());
      return { left: true };
    },

    async members(input: {
      circleId: string;
      userId: string;
      page: number;
      pageSize: number;
    }): Promise<CircleMembersPage> {
      const result = await readable(input.circleId, input.userId);
      if (!result.membership) throw CircleErrors.notFound();
      const page = await repo().listMembers(
        input.circleId,
        input.page,
        input.pageSize,
      );
      const items: CircleMember[] = page.items.map((member) => ({
        userId: member.userId,
        displayName: member.user.displayName?.trim() || "Member",
        role: member.role,
        joinedAt: member.joinedAt.toISOString(),
      }));
      return { ...page, items };
    },

    async update(input: {
      circleId: string;
      userId: string;
      name?: string;
      description?: string | null;
      visibility?: "public" | "private";
      language?: string | null;
      country?: string | null;
    }): Promise<CircleSummary> {
      await manager(input.circleId, input.userId, {
        privateNotFound: true,
      });
      const updated = await repo().updateCircle(input.circleId, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description?.trim() || null }
          : {}),
        ...(input.visibility !== undefined
          ? { visibility: input.visibility }
          : {}),
        ...(input.language !== undefined
          ? { language: input.language?.trim() || null }
          : {}),
        ...(input.country !== undefined
          ? { country: input.country?.trim() || null }
          : {}),
      });
      const membership = await repo().findMembership(
        input.circleId,
        input.userId,
      );
      return summary(updated, membership?.status === "active" ? membership.role : null);
    },

    async removeMember(input: {
      circleId: string;
      userId: string;
      targetUserId: string;
    }): Promise<{ removed: true }> {
      const { circle } = await manager(input.circleId, input.userId, {
        privateNotFound: true,
      });
      if (input.targetUserId === circle.ownerId) {
        throw CircleErrors.cannotRemoveOwner();
      }
      const result = await repo().removeMembership(
        input.circleId,
        input.targetUserId,
        now(),
      );
      if (result.count !== 1) throw CircleErrors.notFound();
      return { removed: true };
    },
  };
}

export type CircleService = ReturnType<typeof createCircleService>;

export default createCircleService({ db: getPrisma });
