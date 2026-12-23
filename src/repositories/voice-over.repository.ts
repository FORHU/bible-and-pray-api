import { Prisma, PrismaClient, ReportReason, VoiceOverStatus } from "@prisma/client";

export type Db = PrismaClient | Prisma.TransactionClient;

const withContributor = { user: { select: { id: true, displayName: true } } } as const;

export type VoiceOverRow = Prisma.VoiceOverGetPayload<{ include: typeof withContributor }>;

/** The only code that reads and writes voice-overs and their reports. */
export const voiceOverRepository = (db: Db) => ({
  liveInBook(userId: string, bookId: string) {
    return db.voiceOver.findFirst({ where: { userId, bookId, live: true }, select: { id: true } });
  },

  liveAtVerse(ref: { version: string; bookId: string; chapter: number; verse: number }) {
    return db.voiceOver.findFirst({ where: { ...ref, live: true }, select: { id: true } });
  },

  create(data: {
    id?: string;
    userId: string;
    version: string;
    bookId: string;
    chapter: number;
    verse: number;
    audioKey: string;
    mimeType: string;
    sizeBytes: number;
    durationMs: number;
    sha256?: string;
  }): Promise<VoiceOverRow> {
    return db.voiceOver.create({ data, include: withContributor });
  },

  /** Live voice-overs of a chapter, with whether [viewerId] reported each. */
  chapter(ref: { version: string; bookId: string; chapter: number }, viewerId?: string) {
    return db.voiceOver.findMany({
      where: { ...ref, live: true },
      orderBy: { verse: "asc" },
      include: {
        ...withContributor,
        // Anonymous viewers have reported nothing: take none.
        reports: { where: { reporterId: viewerId }, select: { id: true }, take: viewerId ? 1 : 0 },
      },
    });
  },

  byUser(userId: string): Promise<VoiceOverRow[]> {
    return db.voiceOver.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, include: withContributor });
  },

  countLive(userId: string) {
    return db.voiceOver.count({ where: { userId, live: true } });
  },

  find(id: string) {
    return db.voiceOver.findUnique({ where: { id }, include: withContributor });
  },

  addReport(data: { voiceOverId: string; reporterId: string; reason: ReportReason; description: string | null }) {
    return db.voiceOverReport.create({ data });
  },

  incrementReports(id: string) {
    return db.voiceOver.update({ where: { id }, data: { reportCount: { increment: 1 } }, select: { reportCount: true, status: true } });
  },

  /** Moves [id] to [to] only if it is still in one of [from]. Returns whether it moved. */
  async transition(id: string, from: VoiceOverStatus[], to: VoiceOverStatus, extra: Prisma.VoiceOverUpdateManyMutationInput = {}) {
    const { count } = await db.voiceOver.updateMany({ where: { id, status: { in: from } }, data: { status: to, ...extra } });
    return count === 1;
  },

  logAction(data: { voiceOverId: string; actorId: string | null; action: "flagged" | "under_review" | "approved" | "removed"; note?: string | null }) {
    return db.moderationAction.create({ data });
  },

  /** Records [id]'s offline copy, unless one was recorded first. Returns whether this one was. */
  async setOffline(id: string, data: { sha256: string; offlineKey: string; offlineMimeType: string; offlineSizeBytes: number; offlineSha256: string }) {
    const { count } = await db.voiceOver.updateMany({ where: { id, offlineKey: null }, data });
    return count === 1;
  },

  offlineFailed(id: string, sha256?: string) {
    return db.voiceOver.update({ where: { id }, data: { offlineAttempts: { increment: 1 }, ...(sha256 ? { sha256 } : {}) } });
  },

  /** Live recordings without an offline copy that have failed fewer than [maxAttempts] times, oldest first. */
  needingOffline(limit: number, maxAttempts: number): Promise<VoiceOverRow[]> {
    return db.voiceOver.findMany({
      where: { live: true, offlineKey: null, offlineAttempts: { lt: maxAttempts } },
      orderBy: { createdAt: "asc" },
      take: limit,
      include: withContributor,
    });
  },

  /**
   * A book's live recordings in [statuses] whose readers accepted recording agreement
   * [agreementVersion] and have not withdrawn it, in reading order, for its offline voice manifest.
   * A null [agreementVersion] (testing only) leaves the agreement out of it.
   */
  offlineBook(ref: { version: string; bookId: string }, statuses: VoiceOverStatus[], agreementVersion: string | null) {
    return db.voiceOver.findMany({
      where: {
        ...ref,
        live: true,
        status: { in: statuses },
        ...(agreementVersion === null
          ? {}
          : { user: { recordingAgreements: { some: { version: agreementVersion, withdrawnAt: null } } } }),
      },
      orderBy: [{ chapter: "asc" }, { verse: "asc" }],
      include: withContributor,
    });
  },

  /** [userId]'s acceptance of agreement [version], withdrawn or not; null if never accepted. */
  agreement(userId: string, version: string) {
    return db.recordingAgreement.findUnique({ where: { userId_version: { userId, version } } });
  },

  /** Records [userId]'s acceptance of agreement [version]; accepting again after withdrawing renews it. */
  acceptAgreement(userId: string, version: string) {
    return db.recordingAgreement.upsert({
      where: { userId_version: { userId, version } },
      create: { userId, version },
      update: { acceptedAt: new Date(), withdrawnAt: null },
    });
  },

  /** Withdraws [userId]'s acceptance of agreement [version]. Returns whether one was in force. */
  async withdrawAgreement(userId: string, version: string) {
    const { count } = await db.recordingAgreement.updateMany({ where: { userId, version, withdrawnAt: null }, data: { withdrawnAt: new Date() } });
    return count === 1;
  },

  logManifestFetch(data: { userId: string; version: string; bookId: string; items: number }) {
    return db.voiceManifestFetch.create({ data });
  },

  voicedPerBook(version: string) {
    return db.voiceOver.groupBy({ by: ["bookId"], where: { version, live: true }, _count: { _all: true } });
  },
});
