import { PrismaClient } from "@prisma/client";
import { CircleErrors } from "../models/circle.model";
import {
  CirclePrayerErrors,
  CirclePrayerPage,
  CirclePrayerRequestView,
} from "../models/circle-prayer.model";
import { circleRepository } from "../repositories/circle.repository";
import {
  circlePrayerRepository,
  CirclePrayerRequestRow,
} from "../repositories/circle-prayer.repository";
import { circleActivityRepository } from "../repositories/circle-activity.repository";
import { queuePrayerNotification } from "../repositories/notification.repository";
import { getPrisma } from "../utils/prisma";
import { isUniqueViolation } from "../utils/prisma-errors";

type Deps = { db: () => PrismaClient };

/**
 * A Circle's own prayer board. Every operation re-checks live, active membership (never a cached
 * role), the same guarantee the rest of the Circles API gives: a removed or inactive member loses
 * access on the very next request.
 */
export function createCirclePrayerService({ db }: Deps) {
  const circles = () => circleRepository(db());
  const repo = () => circlePrayerRepository(db());

  /** Active membership is required to see or touch this board at all, public Circles included -
   * the same rule `circleService.members` already applies to the member list. */
  async function activeMember(circleId: string, userId: string) {
    const circle = await circles().findCircle(circleId);
    if (!circle || circle.status === "suspended") throw CircleErrors.notFound();
    const membership = await circles().findMembership(circleId, userId);
    if (membership?.status !== "active") throw CircleErrors.notFound();
    return { circle, membership };
  }

  /** Archived and suspended Circles are read-only, exactly as elsewhere in this API. */
  function requireActiveCircle(circle: { status: string }) {
    if (circle.status !== "active") throw CircleErrors.updateUnavailable();
  }

  async function requestIn(circleId: string, requestId: string) {
    const request = await repo().findById(requestId);
    if (!request || request.circleId !== circleId) throw CirclePrayerErrors.requestNotFound();
    return request;
  }

  const view = (row: CirclePrayerRequestRow, viewerId: string): CirclePrayerRequestView => ({
    id: row.id,
    circleId: row.circleId,
    authorId: row.authorId,
    authorName: row.author.displayName?.trim() || "Member",
    title: row.title,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    answeredAt: row.answeredAt?.toISOString() ?? null,
    prayedCount: row._count.marks,
    prayedByMe: row.marks.length > 0,
    savedByMe: row.saves.length > 0,
    mine: row.authorId === viewerId,
  });

  return {
    async list(input: {
      circleId: string;
      userId: string;
      page: number;
      pageSize: number;
    }): Promise<CirclePrayerPage> {
      await activeMember(input.circleId, input.userId);
      const page = await repo().list(input.circleId, input.userId, input.page, input.pageSize);
      return {
        items: page.items.map((row) => view(row, input.userId)),
        total: page.total,
        page: page.page,
        pageSize: page.pageSize,
      };
    },

    async create(input: {
      circleId: string;
      userId: string;
      title: string;
    }): Promise<CirclePrayerRequestView> {
      const { circle } = await activeMember(input.circleId, input.userId);
      requireActiveCircle(circle);
      const title = input.title.trim();
      const created = await db().$transaction(async (tx) => {
        const request = await circlePrayerRepository(tx).create({
          circleId: input.circleId,
          authorId: input.userId,
          title,
        });
        await circleActivityRepository(tx).create({
          circleId: input.circleId,
          kind: "prayer_asked",
          actorId: input.userId,
          requestId: request.id,
          message: title,
        });
        return request;
      });
      return view(created, input.userId);
    },

    async prayFor(input: {
      circleId: string;
      userId: string;
      requestId: string;
    }): Promise<{ prayedCount: number; prayedByMe: true }> {
      const { circle } = await activeMember(input.circleId, input.userId);
      requireActiveCircle(circle);
      const request = await requestIn(input.circleId, input.requestId);
      if (request.authorId === input.userId) throw CirclePrayerErrors.ownRequest();
      await db().$transaction(async (tx) => {
        const isNewMark = await circlePrayerRepository(tx).tryCreateMark(input.requestId, input.userId);
        if (!isNewMark) return;
        // Only a genuinely new mark gets an activity; a duplicate mark is a safe no-op.
        await circleActivityRepository(tx).create({
          circleId: input.circleId,
          kind: "prayer_answered",
          actorId: input.userId,
          requestId: input.requestId,
          message: `${request.author.displayName?.trim() || "Member"}'s request`,
        });
        await queuePrayerNotification(tx, {
          kind: "circle_prayer",
          recipientId: request.authorId,
          actorId: input.userId,
          requestId: input.requestId,
          circleId: input.circleId,
        });
      });
      return { prayedCount: await repo().countMarks(input.requestId), prayedByMe: true };
    },

    async answer(input: {
      circleId: string;
      userId: string;
      requestId: string;
    }): Promise<CirclePrayerRequestView> {
      const { circle } = await activeMember(input.circleId, input.userId);
      requireActiveCircle(circle);
      const request = await requestIn(input.circleId, input.requestId);
      if (request.authorId !== input.userId) throw CirclePrayerErrors.notAuthor();
      await db().$transaction(async (tx) => {
        const justAnswered = await circlePrayerRepository(tx).markAnswered(input.requestId);
        if (!justAnswered) return;
        // Only the request's first transition to answered gets an activity; a repeat call,
        // already answered, is a safe no-op that changes nothing and writes nothing.
        await circleActivityRepository(tx).create({
          circleId: input.circleId,
          kind: "prayer_request_answered",
          actorId: input.userId,
          requestId: input.requestId,
          message: request.title,
        });
      });
      const updated = await repo().getForViewer(input.requestId, input.userId);
      if (!updated) throw CirclePrayerErrors.requestNotFound();
      return view(updated, input.userId);
    },

    async toggleSaved(input: {
      circleId: string;
      userId: string;
      requestId: string;
    }): Promise<{ savedByMe: boolean }> {
      const { circle } = await activeMember(input.circleId, input.userId);
      requireActiveCircle(circle);
      await requestIn(input.circleId, input.requestId);
      const existing = await repo().findSave(input.requestId, input.userId);
      if (existing) {
        await repo().deleteSave(input.requestId, input.userId);
        return { savedByMe: false };
      }
      try {
        await repo().createSave(input.requestId, input.userId);
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // A concurrent toggle already saved it; the end state is the same either way.
      }
      return { savedByMe: true };
    },
  };
}

export type CirclePrayerService = ReturnType<typeof createCirclePrayerService>;

export default createCirclePrayerService({ db: getPrisma });
