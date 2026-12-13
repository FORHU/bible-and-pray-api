import { PrismaClient } from "@prisma/client";
import { CircleErrors } from "../models/circle.model";
import { CircleActivityPage, CircleActivityView } from "../models/circle-activity.model";
import { circleRepository } from "../repositories/circle.repository";
import { circleActivityRepository, CircleActivityRow } from "../repositories/circle-activity.repository";
import { getPrisma } from "../utils/prisma";

type Deps = { db: () => PrismaClient };

/**
 * A Circle's own activity feed (its Updates tab). Read-only from here: every activity is written
 * by the action that caused it (see circle-prayer.service.ts), atomically with that action, never
 * composed at read time.
 */
export function createCircleActivityService({ db }: Deps) {
  const circles = () => circleRepository(db());
  const repo = () => circleActivityRepository(db());

  /** The same "active membership, public Circles included" rule the prayer board already applies. */
  async function activeMember(circleId: string, userId: string) {
    const circle = await circles().findCircle(circleId);
    if (!circle || circle.status === "suspended") throw CircleErrors.notFound();
    const membership = await circles().findMembership(circleId, userId);
    if (membership?.status !== "active") throw CircleErrors.notFound();
    return { circle, membership };
  }

  const view = (row: CircleActivityRow): CircleActivityView => ({
    id: row.id,
    circleId: row.circleId,
    kind: row.kind,
    actorId: row.actorId,
    actorName: row.actor.displayName?.trim() || "Member",
    requestId: row.requestId,
    message: row.message,
    createdAt: row.createdAt.toISOString(),
  });

  return {
    async list(input: {
      circleId: string;
      userId: string;
      page: number;
      pageSize: number;
    }): Promise<CircleActivityPage> {
      await activeMember(input.circleId, input.userId);
      const page = await repo().list(input.circleId, input.page, input.pageSize);
      return {
        items: page.items.map(view),
        total: page.total,
        page: page.page,
        pageSize: page.pageSize,
      };
    },
  };
}

export type CircleActivityService = ReturnType<typeof createCircleActivityService>;

export default createCircleActivityService({ db: getPrisma });
