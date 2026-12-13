import { Prisma, PrismaClient } from "@prisma/client";

export type CircleReadingDb = PrismaClient | Prisma.TransactionClient;

const include = {
  setBy: { select: { displayName: true } },
} satisfies Prisma.CircleReadingSelectionInclude;

export type CircleReadingSelectionRow = Prisma.CircleReadingSelectionGetPayload<{ include: typeof include }>;

export const circleReadingRepository = (db: CircleReadingDb) => ({
  create(data: {
    circleId: string;
    version: string;
    bookId: string;
    chapter: number;
    setById: string;
  }) {
    return db.circleReadingSelection.create({ data, include });
  },

  /** The newest selection for a Circle - its current one - or null when none has been set yet. */
  current(circleId: string) {
    return db.circleReadingSelection.findFirst({
      where: { circleId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include,
    });
  },

  /** Active members of [circleId] who have marked this exact chapter as read, in their own global
   * reading progress. Removed/inactive members and non-members are excluded by the nested filter. */
  readCount(circleId: string, version: string, bookId: string, chapter: number) {
    return db.chapterRead.count({
      where: {
        version,
        bookId,
        chapter,
        user: { circleMemberships: { some: { circleId, status: "active" } } },
      },
    });
  },
});
