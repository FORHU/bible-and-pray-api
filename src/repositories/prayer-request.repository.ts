import { Prisma, PrismaClient } from "@prisma/client";

export type Db = PrismaClient | Prisma.TransactionClient;

const withRequest = {
  request: {
    include: {
      owner: { select: { displayName: true, city: true, country: true } },
    },
  },
} as const;

export type PrayerRoundRow = Prisma.PrayerRoundGetPayload<{ include: typeof withRequest }>;

const withRounds = {
  rounds: { orderBy: { number: "asc" } },
} as const;

export type PrayerHistoryRow = Prisma.PrayerRequestGetPayload<{ include: typeof withRounds }>;

/** All persistent access for R1 prayer requests. */
export const prayerRequestRepository = (db: Db) => ({
  /** Serializes creates for an individual owner without blocking unrelated owners. */
  async lockOwner(ownerId: string) {
    await db.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${ownerId}::uuid FOR UPDATE`;
  },

  countOpen(ownerId: string, at: Date) {
    return db.prayerRound.count({
      where: {
        status: "active",
        expiresAt: { gt: at },
        request: { ownerId },
      },
    });
  },

  create(data: { ownerId: string; title: string; category: string; text: string; anonymous: boolean; startedAt: Date; expiresAt: Date }) {
    return db.prayerRound.create({
      data: {
        number: 1,
        startedAt: data.startedAt,
        expiresAt: data.expiresAt,
        request: {
          create: {
            ownerId: data.ownerId,
            title: data.title,
            category: data.category,
            kind: "text",
            text: data.text,
            anonymous: data.anonymous,
            createdAt: data.startedAt,
          },
        },
      },
      include: withRequest,
    });
  },

  page(input: { where: Prisma.PrayerRoundWhereInput; page: number; pageSize: number; sort: "newest" | "endingSoon" }) {
    return db.prayerRound.findMany({
      where: input.where,
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize,
      orderBy: input.sort === "endingSoon" ? [{ expiresAt: "asc" }, { id: "asc" }] : [{ startedAt: "desc" }, { id: "desc" }],
      include: withRequest,
    });
  },

  count(where: Prisma.PrayerRoundWhereInput) {
    return db.prayerRound.count({ where });
  },

  categories(where: Prisma.PrayerRoundWhereInput) {
    return db.prayerRound.findMany({
      where,
      distinct: ["requestId"],
      select: { request: { select: { category: true } } },
    });
  },

  history(input: { ownerId: string; at: Date; page: number; pageSize: number }) {
    return db.prayerRequest.findMany({
      where: {
        ownerId: input.ownerId,
        rounds: { none: { status: "active", expiresAt: { gt: input.at } } },
      },
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: withRounds,
    });
  },

  historyCount(input: { ownerId: string; at: Date }) {
    return db.prayerRequest.count({
      where: {
        ownerId: input.ownerId,
        rounds: { none: { status: "active", expiresAt: { gt: input.at } } },
      },
    });
  },
});
