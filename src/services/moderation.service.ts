import { Prisma, PrismaClient, ReportReason, VoiceOverStatus } from "@prisma/client";
import { findTranslationBook } from "../models/bible.model";
import { audioUrl, contributorName, VoiceOverErrors } from "../models/voice-over.model";
import { voiceOverRepository } from "../repositories/voice-over.repository";
import { getPrisma } from "../utils/prisma";

export type ModerationDecision = "review" | "approve" | "remove";

/** Which states each decision may start from, and where it leads. */
const decisions: Record<ModerationDecision, { from: VoiceOverStatus[]; to: VoiceOverStatus }> = {
  review: { from: ["flagged"], to: "under_review" },
  approve: { from: ["active", "flagged", "under_review"], to: "approved" },
  remove: { from: ["active", "flagged", "under_review", "approved"], to: "removed" },
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const itemInclude = { user: { select: { id: true, displayName: true } } } as const;
type ItemRow = Prisma.VoiceOverGetPayload<{ include: typeof itemInclude }>;

/**
 * The admin side of reporting. Voice-overs reach the queue when they collect enough reports
 * (see VoiceOverSvc.report); nothing is hidden until a moderator removes it.
 */
export function createModerationService({ db }: { db: () => PrismaClient }) {
  const reference = (row: { version: string; bookId: string; chapter: number; verse: number }) =>
    `${findTranslationBook(row.version, row.bookId)?.name ?? row.bookId} ${row.chapter}:${row.verse}`;

  const summary = (row: ItemRow) => ({
    id: row.id,
    version: row.version,
    book: row.bookId,
    chapter: row.chapter,
    verse: row.verse,
    reference: reference(row),
    status: row.status,
    reportCount: row.reportCount,
    contributor: { id: row.user.id, name: contributorName(row.user.displayName) },
    audioUrl: audioUrl(row.id),
    createdAt: row.createdAt.toISOString(),
    flaggedAt: row.flaggedAt?.toISOString() ?? null,
  });

  return {
    /**
     * `review` (default): flagged and under review. `reported`: everything still up with at least
     * one report. Most reported first.
     */
    async queue({ scope = "review" }: { scope?: "review" | "reported" } = {}) {
      const where: Prisma.VoiceOverWhereInput =
        scope === "review" ? { status: { in: ["flagged", "under_review"] } } : { status: { not: "removed" }, reportCount: { gt: 0 } };
      const [rows, awaitingReview, totalReports, removedThisWeek] = await Promise.all([
        db().voiceOver.findMany({
          where,
          include: itemInclude,
          orderBy: [{ reportCount: "desc" }, { flaggedAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
          take: 200,
        }),
        db().voiceOver.count({ where: { status: { in: ["flagged", "under_review"] } } }),
        db().voiceOverReport.count(),
        db().voiceOver.count({ where: { status: "removed", removedAt: { gte: new Date(Date.now() - WEEK_MS) } } }),
      ]);

      const ids = rows.map(r => r.id);
      const [tallies, notes] = await Promise.all([
        db().voiceOverReport.groupBy({ by: ["voiceOverId", "reason"], where: { voiceOverId: { in: ids } }, _count: { _all: true } }),
        db().voiceOverReport.findMany({
          where: { voiceOverId: { in: ids }, description: { not: null } },
          orderBy: { createdAt: "desc" },
          select: { voiceOverId: true, description: true },
        }),
      ]);

      const items = rows.map(row => ({
        ...summary(row),
        reasons: Object.fromEntries(
          tallies.filter(t => t.voiceOverId === row.id).map(t => [t.reason, t._count._all]),
        ) as Partial<Record<ReportReason, number>>,
        notes: notes.filter(n => n.voiceOverId === row.id).slice(0, 5).map(n => n.description as string),
      }));
      return { stats: { awaitingReview, totalReports, removedThisWeek }, items };
    },

    async detail(id: string) {
      const row = await db().voiceOver.findUnique({
        where: { id },
        include: {
          ...itemInclude,
          reports: { orderBy: { createdAt: "asc" }, select: { reason: true, description: true, createdAt: true } },
          actions: { orderBy: { createdAt: "asc" }, select: { action: true, actorId: true, note: true, createdAt: true } },
        },
      });
      if (!row) throw VoiceOverErrors.voiceOverNotFound();
      return {
        ...summary(row),
        reports: row.reports.map(r => ({ ...r, createdAt: r.createdAt.toISOString() })),
        actions: row.actions.map(a => ({ ...a, createdAt: a.createdAt.toISOString() })),
      };
    },

    /** Applies a moderator's decision. Moves only from the states the decision allows, atomically. */
    async decide({ id, actorId, action, note }: { id: string; actorId: string; action: ModerationDecision; note?: string | null }) {
      const { from, to } = decisions[action];
      return db().$transaction(async tx => {
        const repo = voiceOverRepository(tx);
        const extra = to === "removed" ? { live: null, removedAt: new Date() } : {};
        if (!(await repo.transition(id, from, to, extra))) {
          const current = await repo.find(id);
          if (!current) throw VoiceOverErrors.voiceOverNotFound();
          throw VoiceOverErrors.invalidTransition(current.status);
        }
        await repo.logAction({ voiceOverId: id, actorId, action: to as "under_review" | "approved" | "removed", note: note?.trim() || null });
        return { status: to };
      });
    },
  };
}

export type ModerationService = ReturnType<typeof createModerationService>;

export default createModerationService({ db: getPrisma });
