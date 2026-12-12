import { Prisma, PrismaClient, CircleInviteType } from "@prisma/client";

export type CircleDb = PrismaClient | Prisma.TransactionClient;
type CircleMembershipWithCircle = Prisma.CircleMembershipGetPayload<{
  include: { circle: true };
}>;

export const circleRepository = (db: CircleDb) => ({
  findCircle(id: string) {
    return db.circle.findUnique({ where: { id } });
  },

  createCircle(data: {
    name: string;
    description: string | null;
    visibility: "public" | "private";
    ownerId: string;
    language: string | null;
    country: string | null;
  }) {
    return db.circle.create({ data });
  },

  updateCircle(
    id: string,
    data: {
      name?: string;
      description?: string | null;
      visibility?: "public" | "private";
      language?: string | null;
      country?: string | null;
    },
  ) {
    return db.circle.update({ where: { id }, data });
  },

  findMembership(circleId: string, userId: string) {
    return db.circleMembership.findUnique({
      where: { circleId_userId: { circleId, userId } },
    });
  },

  createMembership(data: {
    circleId: string;
    userId: string;
    role: "owner" | "admin" | "member";
    joinedAt?: Date;
  }) {
    return db.circleMembership.create({ data });
  },

  reactivateMembership(id: string, joinedAt: Date) {
    return db.circleMembership.update({
      where: { id },
      data: {
        role: "member",
        status: "active",
        joinedAt,
        leftAt: null,
      },
    });
  },

  leaveMembership(id: string, leftAt: Date) {
    return db.circleMembership.update({
      where: { id },
      data: { status: "left", leftAt },
    });
  },

  /** Only an active membership is removed, so a repeat or already-left call is a safe no-op. */
  removeMembership(circleId: string, userId: string, removedAt: Date) {
    return db.circleMembership.updateMany({
      where: { circleId, userId, status: "active" },
      data: { status: "removed", leftAt: removedAt },
    });
  },

  async listForUser(userId: string, page: number, pageSize: number) {
    const where: Prisma.CircleMembershipWhereInput = {
      userId,
      status: "active" as const,
      circle: { is: { status: { in: ["active", "archived"] } } },
    };
    const [items, total] = await Promise.all([
      db.circleMembership.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ joinedAt: "desc" }, { id: "desc" }],
        include: { circle: true },
      }),
      db.circleMembership.count({ where }),
    ]);
    return {
      items: items as unknown as CircleMembershipWithCircle[],
      total,
      page,
      pageSize,
    };
  },

  async discover(input: {
    userId: string;
    q?: string;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.CircleWhereInput = {
      visibility: "public",
      status: "active",
      ...(input.q
        ? { name: { contains: input.q, mode: "insensitive" } }
        : {}),
    };
    const [circles, total] = await Promise.all([
      db.circle.findMany({
        where,
        skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
      db.circle.count({ where }),
    ]);
    const memberships = circles.length
      ? await db.circleMembership.findMany({
          where: {
            userId: input.userId,
            status: "active",
            circleId: { in: circles.map((circle) => circle.id) },
          },
          select: { circleId: true, role: true },
        })
      : [];
    return {
      circles,
      membershipsByCircle: new Map(
        memberships.map((membership) => [membership.circleId, membership.role]),
      ),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  },

  createOwnerMembership(circleId: string, userId: string, joinedAt: Date) {
    return db.circleMembership.create({
      data: { circleId, userId, role: "owner", status: "active", joinedAt },
    });
  },

  createInvite(data: {
    circleId: string;
    codeHash: string;
    type: CircleInviteType;
    expiresAt: Date | null;
    maxUses: number | null;
    createdByUserId: string;
  }) {
    return db.circleInvite.create({ data });
  },

  revokeInvites(circleId: string, revokedAt: Date) {
    return db.circleInvite.updateMany({
      where: { circleId, revokedAt: null },
      data: { revokedAt },
    });
  },

  revokeInvite(circleId: string, id: string, revokedAt: Date) {
    return db.circleInvite.updateMany({
      where: { id, circleId, revokedAt: null },
      data: { revokedAt },
    });
  },

  findInviteByHash(codeHash: string) {
    return db.circleInvite.findUnique({
      where: { codeHash },
      include: { circle: true },
    });
  },

  /** Reserves one use only while the invitation is still valid and below its configured limit. */
  consumeInvite(input: {
    id: string;
    type: CircleInviteType;
    maxUses: number | null;
    now: Date;
  }) {
    const limit =
      input.type === "single_use"
        ? Math.min(input.maxUses ?? 1, 1)
        : input.maxUses;
    const guards: Prisma.CircleInviteWhereInput[] = [
      { OR: [{ expiresAt: null }, { expiresAt: { gt: input.now } }] },
    ];
    if (limit !== null) guards.push({ useCount: { lt: limit } });
    return db.circleInvite.updateMany({
      where: {
        id: input.id,
        type: input.type,
        revokedAt: null,
        AND: guards,
      },
      data: { useCount: { increment: 1 } },
    });
  },

  async listMembers(circleId: string, page: number, pageSize: number) {
    const rows = await db.circleMembership.findMany({
      where: { circleId, status: "active" },
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
      orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
      select: {
        userId: true,
        role: true,
        joinedAt: true,
        user: { select: { displayName: true } },
      },
    });
    const hasMore = rows.length > pageSize;
    return {
      items: rows.slice(0, pageSize),
      page,
      pageSize,
      hasMore,
    };
  },
});
