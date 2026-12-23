import { Prisma, PrismaClient } from "@prisma/client";

export type NotificationDb = PrismaClient | Prisma.TransactionClient;

/**
 * Queues "someone prayed for your request" for the request's owner, inside the caller's
 * transaction, so the prayer and its notification are saved together and a push that fails
 * later never fails the prayer. Praying for your own request queues nothing.
 */
export async function queuePrayerNotification(
  db: NotificationDb,
  input: {
    kind: "prayer_wall" | "circle_prayer";
    recipientId: string;
    actorId: string;
    requestId: string;
    circleId?: string | null;
  },
) {
  if (input.recipientId === input.actorId) return;
  const actor = await db.user.findUnique({
    where: { id: input.actorId },
    select: { displayName: true },
  });
  await db.notificationOutbox.create({
    data: {
      kind: input.kind,
      recipientId: input.recipientId,
      requestId: input.requestId,
      circleId: input.circleId ?? null,
      actorName: actor?.displayName?.trim() || null,
    },
  });
}
