import { PrismaClient } from "@prisma/client";
import {
  MAX_OPEN_PRAYER_REQUESTS,
  PrayerHistoryEntry,
  PrayerHistoryPage,
  PrayerPage,
  PrayerRequestErrors,
  PrayerRequestView,
} from "../models/prayer-request.model";
import { PrayerHistoryRow, PrayerRoundRow, prayerRequestRepository } from "../repositories/prayer-request.repository";
import { getPrisma } from "../utils/prisma";

type Deps = { db: () => PrismaClient; now?: () => Date };

export type PrayerWallInput = {
  viewerId: string;
  q?: string;
  sort: "newest" | "endingSoon";
  saved: boolean;
  notPrayedToday: boolean;
  category?: string;
  minPrayerCount?: number;
  maxPrayerCount?: number;
  page: number;
  pageSize: number;
};

const locationOf = (owner: { city: string | null; country: string | null }) => [owner.city, owner.country].filter(Boolean).join(", ");

export function createPrayerRequestService({ db, now = () => new Date() }: Deps) {
  const repo = () => prayerRequestRepository(db());

  const roundStatus = (round: { status: "active" | "expired"; expiresAt: Date }, at: Date) =>
    round.status === "active" && round.expiresAt <= at ? "expired" : round.status;

  const view = (row: PrayerRoundRow, viewerId: string, at: Date): PrayerRequestView => {
    const request = row.request;
    const startedAt = row.startedAt.toISOString();
    const requester = request.anonymous
      ? { name: "Anonymous", location: "" }
      : { name: request.owner.displayName?.trim() || "A prayer partner", location: locationOf(request.owner) };
    return {
      id: request.id,
      roundId: row.id,
      roundNumber: row.number,
      title: request.title,
      category: request.category,
      kind: request.kind,
      text: request.text,
      anonymous: request.anonymous,
      isMine: request.ownerId === viewerId,
      requester,
      createdAt: request.createdAt.toISOString(),
      day: startedAt.slice(0, 10),
      dayStartedAt: startedAt,
      expiresAt: row.expiresAt.toISOString(),
      status: roundStatus(row, at),
      prayerCount: 0,
      full: false,
      saved: false,
      prayedToday: false,
      requestAudioUrl: null,
      requestDurationMs: null,
      prayers: [],
    };
  };

  const historyView = (request: PrayerHistoryRow, at: Date): PrayerHistoryEntry => ({
    id: request.id,
    title: request.title,
    category: request.category,
    kind: request.kind,
    text: request.text,
    anonymous: request.anonymous,
    createdAt: request.createdAt.toISOString(),
    people: 0,
    prayerIds: [],
    answered: false,
    postedToday: false,
    rounds: request.rounds.map(round => ({
      id: round.id,
      roundNumber: round.number,
      startedAt: round.startedAt.toISOString(),
      expiresAt: round.expiresAt.toISOString(),
      status: roundStatus(round, at),
      prayerCount: 0,
      answeredAt: null,
      prayers: [],
    })),
  });

  const activeWhere = (at: Date) => ({ status: "active" as const, expiresAt: { gt: at } });
  const emptyPage = (page: number, pageSize: number): PrayerPage => ({ items: [], categories: [], total: 0, page, pageSize });

  return {
    async create(input: { ownerId: string; title: string; category: string; text: string; anonymous: boolean }) {
      const { created, startedAt } = await db().$transaction(async tx => {
        const transactionalRepo = prayerRequestRepository(tx);
        // This PostgreSQL row lock lasts through the count and insert. Same-owner calls therefore
        // queue and recount; calls for other owners lock different rows and proceed independently.
        await transactionalRepo.lockOwner(input.ownerId);
        const startedAt = now();
        if ((await transactionalRepo.countOpen(input.ownerId, startedAt)) >= MAX_OPEN_PRAYER_REQUESTS) {
          throw PrayerRequestErrors.openLimit();
        }
        const created = await transactionalRepo.create({
          ...input,
          startedAt,
          expiresAt: new Date(startedAt.getTime() + 24 * 60 * 60 * 1000),
        });
        return { created, startedAt };
      });
      return view(created, input.ownerId, startedAt);
    },

    async wall(input: PrayerWallInput): Promise<PrayerPage> {
      // Saved requests and voice prayers are not implemented in R1. Thus a saved-only query has
      // no matches, every active round is "not prayed today", and its prayer count is always zero.
      if (input.saved || (input.minPrayerCount !== undefined && input.minPrayerCount > 0)) {
        return emptyPage(input.page, input.pageSize);
      }

      const at = now();
      const where = {
        ...activeWhere(at),
        request: {
          ...(input.category ? { category: input.category } : {}),
          ...(input.q
            ? {
                OR: [
                  { title: { contains: input.q, mode: "insensitive" as const } },
                  { text: { contains: input.q, mode: "insensitive" as const } },
                  { category: { contains: input.q, mode: "insensitive" as const } },
                  {
                    AND: [
                      { anonymous: false },
                      {
                        owner: {
                          is: {
                            OR: [
                              { displayName: { contains: input.q, mode: "insensitive" as const } },
                              { city: { contains: input.q, mode: "insensitive" as const } },
                              { country: { contains: input.q, mode: "insensitive" as const } },
                            ],
                          },
                        },
                      },
                    ],
                  },
                ],
              }
            : {}),
        },
      };
      const [rows, total, categories] = await Promise.all([
        repo().page({ where, page: input.page, pageSize: input.pageSize, sort: input.sort }),
        repo().count(where),
        repo().categories(where),
      ]);
      return {
        items: rows.map(row => view(row, input.viewerId, at)),
        categories: [...new Set(categories.map(row => row.request.category))].sort((a, b) => a.localeCompare(b)),
        total,
        page: input.page,
        pageSize: input.pageSize,
      };
    },

    async mine(input: { ownerId: string; page: number; pageSize: number }): Promise<PrayerPage> {
      const at = now();
      const where = { request: { ownerId: input.ownerId } };
      const [rows, total] = await Promise.all([
        repo().page({ where, page: input.page, pageSize: input.pageSize, sort: "newest" }),
        repo().count(where),
      ]);
      return {
        items: rows.map(row => view(row, input.ownerId, at)),
        categories: [],
        total,
        page: input.page,
        pageSize: input.pageSize,
      };
    },

    async history(input: { ownerId: string; page: number; pageSize: number }): Promise<PrayerHistoryPage> {
      const at = now();
      const [rows, total] = await Promise.all([
        repo().history({ ...input, at }),
        repo().historyCount({ ownerId: input.ownerId, at }),
      ]);
      return {
        items: rows.map(row => historyView(row, at)),
        total,
        page: input.page,
        pageSize: input.pageSize,
      };
    },
  };
}

export type PrayerRequestService = ReturnType<typeof createPrayerRequestService>;

export default createPrayerRequestService({ db: getPrisma });
