import { Prisma, PrismaClient } from "@prisma/client";

export type CirclePrayerDb = PrismaClient | Prisma.TransactionClient;

const include = (viewerId: string) => ({
  author: { select: { displayName: true } },
  _count: { select: { marks: true } },
  marks: { where: { userId: viewerId }, select: { userId: true } },
  saves: { where: { userId: viewerId }, select: { userId: true } },
}) satisfies Prisma.CirclePrayerRequestInclude;

export type CirclePrayerRequestRow = Prisma.CirclePrayerRequestGetPayload<{
  include: ReturnType<typeof include>;
}>;

export const circlePrayerRepository = (db: CirclePrayerDb) => ({
  create(data: { circleId: string; authorId: string; title: string }) {
    return db.circlePrayerRequest.create({
      data,
      include: include(data.authorId),
    });
  },

  findById(id: string) {
    return db.circlePrayerRequest.findUnique({
      where: { id },
      include: { author: { select: { displayName: true } } },
    });
  },

  async list(circleId: string, viewerId: string, page: number, pageSize: number) {
    const where: Prisma.CirclePrayerRequestWhereInput = { circleId };
    const [items, total] = await Promise.all([
      db.circlePrayerRequest.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: include(viewerId),
      }),
      db.circlePrayerRequest.count({ where }),
    ]);
    return { items, total, page, pageSize };
  },

  findMark(requestId: string, userId: string) {
    return db.circlePrayerMark.findUnique({
      where: { requestId_userId: { requestId, userId } },
    });
  },

  /**
   * Inserts a mark only if one does not already exist, and says whether it actually did: `true`
   * for a genuinely new mark, `false` for an already-existing one. Uses `skipDuplicates` (an
   * atomic `ON CONFLICT DO NOTHING`) rather than catching a unique-violation, because the latter
   * would abort an enclosing `$transaction` and make the activity write that must accompany a new
   * mark impossible to commit alongside it.
   */
  async tryCreateMark(requestId: string, userId: string): Promise<boolean> {
    const result = await db.circlePrayerMark.createMany({
      data: [{ requestId, userId }],
      skipDuplicates: true,
    });
    return result.count === 1;
  },

  countMarks(requestId: string) {
    return db.circlePrayerMark.count({ where: { requestId } });
  },

  findSave(requestId: string, userId: string) {
    return db.circlePrayerSave.findUnique({
      where: { userId_requestId: { userId, requestId } },
    });
  },

  createSave(requestId: string, userId: string) {
    return db.circlePrayerSave.create({ data: { requestId, userId } });
  },

  deleteSave(requestId: string, userId: string) {
    return db.circlePrayerSave.deleteMany({ where: { requestId, userId } });
  },
});
