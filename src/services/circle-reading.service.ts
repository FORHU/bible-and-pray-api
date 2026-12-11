import { PrismaClient } from "@prisma/client";
import { findTranslation, findTranslationBook } from "../models/bible.model";
import { CircleErrors } from "../models/circle.model";
import { CircleReadingErrors, CircleReadingSelectionView } from "../models/circle-reading.model";
import { circleRepository } from "../repositories/circle.repository";
import {
  circleReadingRepository,
  CircleReadingSelectionRow,
} from "../repositories/circle-reading.repository";
import { circleActivityRepository } from "../repositories/circle-activity.repository";
import { getPrisma } from "../utils/prisma";

type Deps = { db: () => PrismaClient };

/**
 * A Circle's own shared reading selection: the translation, book and chapter its active members
 * are reading together right now. Append-only - changing it inserts a new row, so the current
 * selection is simply the newest one. Every operation re-checks live, active membership, the same
 * guarantee the rest of the Circles API gives.
 */
export function createCircleReadingService({ db }: Deps) {
  const circles = () => circleRepository(db());
  const repo = () => circleReadingRepository(db());

  /** Active membership is required to see or touch this at all, public Circles included - the
   * same rule the prayer board and activity feed already apply. */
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

  /** Only owners and admins may set or change the shared selection. */
  function requireManager(membership: { role: string }) {
    if (membership.role !== "owner" && membership.role !== "admin") throw CircleErrors.forbidden();
  }

  /** The translation's book, validated against the real canon and translation - the same check
   * `reading.service.ts` applies to a reader's own progress. */
  function bookOf(version: string, bookId: string, chapter: number) {
    if (!findTranslation(version)) throw CircleReadingErrors.invalidReference();
    const entry = findTranslationBook(version, bookId);
    if (!entry || !Number.isInteger(chapter) || chapter < 1 || chapter > entry.chapters) {
      throw CircleReadingErrors.invalidReference();
    }
    return entry;
  }

  const view = (row: CircleReadingSelectionRow, readCount: number): CircleReadingSelectionView => ({
    version: row.version,
    bookId: row.bookId,
    chapter: row.chapter,
    setBy: {
      userId: row.setById,
      displayName: row.setBy.displayName?.trim() || "Member",
    },
    setAt: row.createdAt.toISOString(),
    readCount,
  });

  return {
    async current(input: {
      circleId: string;
      userId: string;
    }): Promise<CircleReadingSelectionView | null> {
      await activeMember(input.circleId, input.userId);
      const row = await repo().current(input.circleId);
      if (!row) return null;
      const readCount = await repo().readCount(input.circleId, row.version, row.bookId, row.chapter);
      return view(row, readCount);
    },

    async set(input: {
      circleId: string;
      userId: string;
      version: string;
      bookId: string;
      chapter: number;
    }): Promise<CircleReadingSelectionView> {
      const { circle, membership } = await activeMember(input.circleId, input.userId);
      requireActiveCircle(circle);
      requireManager(membership);
      const book = bookOf(input.version, input.bookId, input.chapter);
      const created = await db().$transaction(async (tx) => {
        const row = await circleReadingRepository(tx).create({
          circleId: input.circleId,
          version: input.version,
          bookId: book.id,
          chapter: input.chapter,
          setById: input.userId,
        });
        await circleActivityRepository(tx).create({
          circleId: input.circleId,
          kind: "reading_changed",
          actorId: input.userId,
          requestId: null,
          message: `${book.name} ${input.chapter}`,
        });
        return row;
      });
      // A member may already have this exact chapter in their own global reading progress from
      // before this selection existed; that still counts, so this is a real count, not a reset.
      const readCount = await repo().readCount(input.circleId, created.version, created.bookId, created.chapter);
      return view(created, readCount);
    },
  };
}

export type CircleReadingService = ReturnType<typeof createCircleReadingService>;

export default createCircleReadingService({ db: getPrisma });
