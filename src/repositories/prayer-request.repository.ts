import { Prisma, PrismaClient } from "@prisma/client";
import { PRAYER_VOICE_PREVIEW_SIZE } from "../models/prayer-request.model";

export type Db = PrismaClient | Prisma.TransactionClient;

const profile = { displayName: true, city: true, country: true } as const;
export const withVoices = {
  voices: {
    include: { participant: { include: { account: { select: profile } } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.PrayerRoundInclude;
export const withRequest = (viewerId: string) =>
  ({
    ...withVoices,
    request: {
      include: {
        owner: { select: profile },
        saves: { where: { userId: viewerId }, select: { userId: true } },
      },
    },
  }) as const;

export type PrayerRoundRow = Prisma.PrayerRoundGetPayload<{ include: ReturnType<typeof withRequest> }>;

export const withRequestPreview = (viewerId: string) =>
  ({
    voices: {
      take: PRAYER_VOICE_PREVIEW_SIZE,
      include: { participant: { include: { account: { select: profile } } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    },
    request: {
      include: {
        owner: { select: profile },
        saves: { where: { userId: viewerId }, select: { userId: true } },
      },
    },
  }) satisfies Prisma.PrayerRoundInclude;

export type PrayerRoundPreviewRow = Prisma.PrayerRoundGetPayload<{
  include: ReturnType<typeof withRequestPreview>;
}>;

const withRounds = {
  rounds: { orderBy: { number: "asc" }, include: withVoices },
  participants: { select: { id: true }, orderBy: { id: "asc" } },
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

  create(data: {
    ownerId: string;
    title: string;
    category: string;
    text: string | null;
    audioKey?: string;
    durationMs?: number;
    anonymous: boolean;
    startedAt: Date;
    expiresAt: Date;
  }) {
    return db.prayerRound.create({
      data: {
        number: 1,
        audioKey: data.audioKey,
        durationMs: data.durationMs,
        startedAt: data.startedAt,
        expiresAt: data.expiresAt,
        request: {
          create: {
            ownerId: data.ownerId,
            title: data.title,
            category: data.category,
            kind: data.audioKey ? "voice" : "text",
            text: data.text,
            anonymous: data.anonymous,
            createdAt: data.startedAt,
          },
        },
      },
      include: withRequest(data.ownerId),
    });
  },

  page(input: {
    viewerId: string;
    where: Prisma.PrayerRoundWhereInput;
    page: number;
    pageSize: number;
    sort: "newest" | "endingSoon";
  }) {
    return db.prayerRound.findMany({
      where: input.where,
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize,
      orderBy:
        input.sort === "endingSoon"
          ? [{ expiresAt: "asc" }, { requestId: "asc" }]
          : [{ request: { createdAt: "desc" } }, { requestId: "desc" }],
      include: withRequestPreview(input.viewerId),
    });
  },

  count(where: Prisma.PrayerRoundWhereInput) {
    return db.prayerRound.count({ where });
  },

  categories(where: Prisma.PrayerRoundWhereInput) {
    return db.prayerRequest.groupBy({
      by: ["category"],
      where: { rounds: { some: where } },
    });
  },

  history(input: { ownerId: string; at: Date; page: number; pageSize: number }) {
    return db.prayerRequest.findMany({
      where: {
        ownerId: input.ownerId,
        rounds: { some: { OR: [{ status: { not: "active" } }, { expiresAt: { lte: input.at } }] } },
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
        rounds: { some: { OR: [{ status: { not: "active" } }, { expiresAt: { lte: input.at } }] } },
      },
    });
  },
});
