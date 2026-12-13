import { CircleActivityKind, Prisma, PrismaClient } from "@prisma/client";

export type CircleActivityDb = PrismaClient | Prisma.TransactionClient;

const include = {
  actor: { select: { displayName: true } },
} satisfies Prisma.CircleActivityInclude;

export type CircleActivityRow = Prisma.CircleActivityGetPayload<{ include: typeof include }>;

export const circleActivityRepository = (db: CircleActivityDb) => ({
  create(data: {
    circleId: string;
    kind: CircleActivityKind;
    actorId: string;
    requestId?: string | null;
    message: string;
  }) {
    return db.circleActivity.create({ data, include });
  },

  async list(circleId: string, page: number, pageSize: number) {
    const where: Prisma.CircleActivityWhereInput = { circleId };
    const [items, total] = await Promise.all([
      db.circleActivity.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include,
      }),
      db.circleActivity.count({ where }),
    ]);
    return { items, total, page, pageSize };
  },
});
