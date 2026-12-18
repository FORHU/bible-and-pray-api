import { S3Client } from "@aws-sdk/client-s3";
import path from "path";
import { AUDIO_STORAGE_DIR } from "../config";
import { FileStorage, LocalFileStorage } from "./audio-storage.service";
import { S3FileStorage } from "./s3-audio-storage.service";
import { inspectAudio } from "../utils/audio.util";
import { PrismaClient, Prisma, PrayerRoundStatus } from "@prisma/client";
import {
  MAX_OPEN_PRAYER_REQUESTS,
  PrayerHistoryEntry,
  PrayerHistoryPage,
  PrayerPage,
  PrayerRequestErrors,
  PrayerRequestView,
  PrayerRequestError,
  PrayerVoicePage,
  PRAYER_VOICE_PREVIEW_SIZE,
} from "../models/prayer-request.model";
import {
  PrayerHistoryRow,
  PrayerRoundPreviewRow,
  PrayerRoundRow,
  withRequest,
  withRequestPreview,
  prayerRequestRepository,
} from "../repositories/prayer-request.repository";
import { queuePrayerNotification } from "../repositories/notification.repository";
import { getPrisma } from "../utils/prisma";

const transactionOptions = { maxWait: 10_000, timeout: 10_000 };
const dayMs = 24 * 60 * 60 * 1000;
const PRAYER_RECORDINGS_PREFIX = "verse-recordings/prayers/";
const local = new LocalFileStorage(path.join(AUDIO_STORAGE_DIR, "prayers"));
const bucket = process.env.AUDIO_S3_BUCKET?.trim();
// Only the shared FileStorage methods are used here - this backend is never given the optional
// presigned-upload capability (see S3PresignedUploadStorage in s3-audio-storage.service.ts), so
// Prayer always proxies uploads through the backend, never direct to S3.
const defaultStorage: FileStorage = bucket ? new S3FileStorage(bucket, new S3Client({}), local, PRAYER_RECORDINGS_PREFIX) : local;
const missing = () => new PrayerRequestError(404, "not_found", "Prayer not found.");
const closed = () => new PrayerRequestError(409, "round_expired", "This round has closed.");
const denied = () => new PrayerRequestError(403, "owner_only", "Only the requester can do that.");
const expired = () => new PrayerRequestError(410, "audio_expired", "This recording has expired.");
const nextDay = (date: Date) => new Date(date.getTime() + dayMs);

type Deps = { db: () => PrismaClient; storage?: FileStorage; now?: () => Date };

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

const locationOf = (owner: { city: string | null; country: string | null }) =>
  [owner.city, owner.country].filter(Boolean).join(", ");

export function createPrayerRequestService({ db, storage = defaultStorage, now = () => new Date() }: Deps) {
  const repo = () => prayerRequestRepository(db());

  const roundStatus = (round: { status: PrayerRoundStatus; expiresAt: Date }, at: Date) =>
    round.status === "active" && round.expiresAt <= at ? "expired" : round.status;

  function voiceView(
    voice: PrayerRoundRow["voices"][number],
    request: { id: string; anonymous: boolean; ownerId: string },
    viewer: string,
    at: Date,
  ) {
    const { participant } = voice;
    const hidden = request.anonymous && participant.accountId === request.ownerId && viewer !== request.ownerId;
    const name = hidden ? "A prayer partner" : participant.account.displayName?.trim() || "Prayer partner";
    const audioAvailable = !!voice.audioKey && at < voice.audioExpiresAt;
    return {
      id: voice.id,
      roundId: voice.roundId,
      requestId: request.id,
      createdAt: voice.createdAt.toISOString(),
      durationMs: voice.durationMs,
      mimeType: voice.mimeType,
      audioExpiresAt: voice.audioExpiresAt.toISOString(),
      audioAvailable,
      audioUrl: audioAvailable ? `/v1/prayers/recordings/${voice.id}/audio` : null,
      mine: participant.accountId === viewer,
      contributor: { id: hidden ? null : participant.id, name },
      responder: { name, location: hidden ? "" : locationOf(participant.account) },
      transcript: null,
    };
  }

  const view = (
    row: PrayerRoundRow | PrayerRoundPreviewRow,
    viewerId: string,
    at: Date,
    viewerHasPrayed = row.voices.some((voice) => voice.participant.accountId === viewerId),
  ): PrayerRequestView => {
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
      kind: request.kind === "voice" && row.number > 1 && !row.durationMs ? "text" : request.kind,
      text: request.text ?? (row.number > 1 ? request.title : null),
      anonymous: request.anonymous,
      isMine: request.ownerId === viewerId,
      requester,
      createdAt: request.createdAt.toISOString(),
      day: startedAt.slice(0, 10),
      dayStartedAt: startedAt,
      expiresAt: row.expiresAt.toISOString(),
      status: roundStatus(row, at),
      prayerCount: row.prayerCount,
      full: row.prayerCount >= 100,
      saved: request.saves.length > 0,
      prayedToday: viewerHasPrayed,
      requestAudioUrl: row.audioKey && row.expiresAt > at ? `/v1/prayers/rounds/${row.id}/audio` : null,
      requestDurationMs: row.durationMs,
      prayers: row.voices
        .slice(0, PRAYER_VOICE_PREVIEW_SIZE)
        .map((v) => voiceView(v, request, viewerId, at)),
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
    people: request.participants.length,
    prayerIds: request.participants.map((p) => p.id),
    answered: request.rounds[request.rounds.length - 1]?.status === "answered",
    postedToday: request.rounds.some((r) => nextDay(r.startedAt) > at),
    rounds: request.rounds.map((round) => ({
      id: round.id,
      roundNumber: round.number,
      startedAt: round.startedAt.toISOString(),
      expiresAt: round.expiresAt.toISOString(),
      status: roundStatus(round, at),
      prayerCount: round.prayerCount,
      answeredAt: round.answeredAt?.toISOString() ?? null,
      prayers: round.voices.map((v) => voiceView(v, request, request.ownerId, at)),
    })),
  });

  const activeWhere = (at: Date) => ({ status: "active" as const, expiresAt: { gt: at } });
  async function create(input: {
    ownerId: string;
    title: string;
    category: string;
    text: string | null;
    anonymous: boolean;
    audioKey?: string;
    durationMs?: number;
  }) {
    const { created, startedAt } = await db().$transaction(async (tx) => {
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
    }, transactionOptions);
    return view(created, input.ownerId, startedAt);
  }

  async function latest(tx: Prisma.TransactionClient, requestId: string, viewerId: string) {
    await tx.$queryRaw`SELECT id FROM prayer_requests WHERE id = ${requestId}::uuid FOR UPDATE`;
    const row = await tx.prayerRound.findFirst({
      where: { requestId },
      orderBy: { number: "desc" },
      include: withRequest(viewerId),
    });
    if (!row) throw missing();
    return row;
  }

  async function withUpload<T>(
    bytes: Buffer,
    maxSeconds: number,
    commit: (key: string, info: ReturnType<typeof inspectAudio>) => Promise<T>,
  ) {
    let info;
    try {
      info = inspectAudio(bytes);
      if (!Number.isFinite(info.durationMs) || info.durationMs <= 0 || info.durationMs > maxSeconds * 1000)
        throw new Error();
    } catch {
      throw new PrayerRequestError(
        400,
        "invalid_audio",
        `Use a WAV or M4A recording up to ${maxSeconds} seconds long.`,
      );
    }
    const key = await storage.save(bytes, { contentType: info.mimeType, extension: info.format });
    try {
      return await commit(key, info);
    } catch (error) {
      await storage.remove(key);
      throw error;
    }
  }

  const actions = {
    createVoice(
      input: { ownerId: string; title: string; category: string; text: string | null; anonymous: boolean },
      bytes: Buffer,
    ) {
      return withUpload(bytes, 60, (audioKey, info) => create({ ...input, audioKey, durationMs: info.durationMs }));
    },
    async reply(requestId: string, roundId: string, viewer: string, bytes: Buffer) {
      return withUpload(bytes, 20, (audioKey, info) =>
        db().$transaction(async (tx) => {
          const row = await latest(tx, requestId, viewer);
          const at = now();
          if (row.id !== roundId || row.status !== "active" || at >= row.expiresAt) throw closed();
          if (row.voices.some((v) => v.participant.accountId === viewer))
            throw new PrayerRequestError(409, "already_prayed", "You already prayed in this round.");
          if (row.prayerCount >= 100)
            throw new PrayerRequestError(409, "round_full", "This round has reached 100 prayers.");
          const participant = await tx.prayerParticipant.upsert({
            where: { requestId_accountId: { requestId, accountId: viewer } },
            create: { requestId, accountId: viewer },
            update: {},
          });
          const voice = await tx.prayerVoice.create({
            data: {
              roundId,
              participantId: participant.id,
              createdAt: at,
              audioExpiresAt: nextDay(at),
              audioKey,
              durationMs: info.durationMs,
              mimeType: info.mimeType,
            },
            include: {
              participant: { include: { account: { select: { displayName: true, city: true, country: true } } } },
            },
          });
          await tx.prayerRound.update({ where: { id: roundId }, data: { prayerCount: { increment: 1 } } });
          await queuePrayerNotification(tx, { kind: "prayer_wall", recipientId: row.request.ownerId, actorId: viewer, requestId });
          return voiceView(voice, row.request, viewer, at);
        }, transactionOptions),
      );
    },
    async save(requestId: string, userId: string, saved: boolean) {
      if (!(await db().prayerRequest.findUnique({ where: { id: requestId }, select: { id: true } }))) throw missing();
      if (saved)
        await db().prayerSave.upsert({
          where: { userId_requestId: { requestId, userId } },
          create: { requestId, userId },
          update: {},
        });
      else await db().prayerSave.deleteMany({ where: { requestId, userId } });
      return { saved };
    },
    answered(requestId: string, viewer: string) {
      return db().$transaction(async (tx) => {
        const row = await latest(tx, requestId, viewer);
        if (row.request.ownerId !== viewer) throw denied();
        if (!row.answeredAt)
          await tx.prayerRound.update({ where: { id: row.id }, data: { status: "answered", answeredAt: now() } });
        return { answered: true };
      }, transactionOptions);
    },
    // Terminal, owner-only, and permanent: a cancelled round can never be reopened (see reopen's
    // own explicit "cancelled" guard below), unlike a naturally expired one. Reuses `closed()` for
    // both an already-expired and an already-cancelled round, since both are simply no longer the
    // caller's open round to act on.
    cancel(requestId: string, viewer: string) {
      return db().$transaction(async (tx) => {
        const row = await latest(tx, requestId, viewer);
        if (row.request.ownerId !== viewer) throw denied();
        const at = now();
        if (row.status === "answered")
          throw new PrayerRequestError(409, "already_answered", "This request has been answered.");
        if (row.status !== "active" || row.expiresAt <= at) throw closed();
        await tx.prayerRound.update({ where: { id: row.id }, data: { status: "cancelled", cancelledAt: at } });
        return { cancelled: true };
      }, transactionOptions);
    },
    reopen(requestId: string, viewer: string) {
      return db().$transaction(async (tx) => {
        const repository = prayerRequestRepository(tx);
        await repository.lockOwner(viewer);
        const row = await latest(tx, requestId, viewer);
        if (row.request.ownerId !== viewer) throw denied();
        const at = now();
        if (row.status === "answered")
          throw new PrayerRequestError(409, "already_answered", "This request has been answered.");
        // Checked before the natural-expiration branch below and independent of `expiresAt`: a
        // cancelled round is withdrawn by its owner's own choice, so it must stay non-reopenable
        // even once enough time has passed that `expiresAt` alone would otherwise read as expired.
        if (row.status === "cancelled")
          throw new PrayerRequestError(409, "round_cancelled", "This request was cancelled and cannot be reopened.");
        if (row.expiresAt > at)
          throw new PrayerRequestError(409, "active_round_exists", "This request already has an open round.");
        if ((await repository.countOpen(viewer, at)) >= MAX_OPEN_PRAYER_REQUESTS) throw PrayerRequestErrors.openLimit();
        await tx.prayerRound.update({ where: { id: row.id }, data: { status: "expired" } });
        const created = await tx.prayerRound.create({
          data: { requestId, number: row.number + 1, startedAt: at, expiresAt: nextDay(at) },
          include: withRequest(viewer),
        });
        return view(created, viewer, at);
      }, transactionOptions);
    },
    async audio(id: string, viewer: string, response: boolean) {
      const voice = response
        ? await db().prayerVoice.findUnique({ where: { id }, include: { participant: true } })
        : null;
      if (response && !voice) throw missing();
      const row = await db().prayerRound.findUnique({
        where: { id: voice?.roundId ?? id },
        include: { request: true },
      });
      if (!row || (!voice && !row.durationMs)) throw missing();
      const at = now();
      if (
        roundStatus(row, at) !== "active" &&
        viewer !== row.request.ownerId &&
        viewer !== voice?.participant.accountId
      )
        throw missing();
      const deadline = voice?.audioExpiresAt ?? row.expiresAt;
      const key = voice ? voice.audioKey : row.audioKey;
      if (!key || at >= deadline) throw expired();
      let bytes;
      try {
        bytes = await storage.read(key);
      } catch {
        throw new PrayerRequestError(503, "storage_unavailable", "Recording temporarily unavailable.");
      }
      if (now() >= deadline) throw expired();
      return { bytes, deadline, mime: key.endsWith(".wav") ? "audio/wav" : "audio/mp4" };
    },
    async responses(input: {
      requestId: string;
      roundId: string;
      viewerId: string;
      page: number;
      pageSize: number;
    }): Promise<PrayerVoicePage> {
      const round = await db().prayerRound.findFirst({
        where: { id: input.roundId, requestId: input.requestId },
        select: {
          id: true,
          status: true,
          expiresAt: true,
          request: { select: { id: true, anonymous: true, ownerId: true } },
        },
      });
      if (!round) throw missing();

      const at = now();
      const owner = round.request.ownerId === input.viewerId;
      const active = roundStatus(round, at) === "active";
      const where: Prisma.PrayerVoiceWhereInput = {
        roundId: round.id,
        ...(!owner && !active ? { participant: { accountId: input.viewerId } } : {}),
      };
      const [rows, total] = await Promise.all([
        db().prayerVoice.findMany({
          where,
          skip: (input.page - 1) * input.pageSize,
          take: input.pageSize,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          include: {
            participant: { include: { account: { select: { displayName: true, city: true, country: true } } } },
          },
        }),
        db().prayerVoice.count({ where }),
      ]);
      // An expired round is visible to its owner, or to a contributor for their own recording.
      if (!owner && !active && total === 0) throw missing();
      return {
        items: rows.map((voice) => voiceView(voice, round.request, input.viewerId, at)),
        total,
        page: input.page,
        pageSize: input.pageSize,
      };
    },
    async purgeExpiredAudio() {
      const at = now();
      const rounds = await db().prayerRound.findMany({
        where: { audioKey: { not: null }, expiresAt: { lte: at } },
        select: { id: true, audioKey: true },
      });
      const voices = await db().prayerVoice.findMany({
        where: { audioKey: { not: null }, audioExpiresAt: { lte: at } },
        select: { id: true, audioKey: true },
      });
      for (const row of rounds) {
        await storage.remove(row.audioKey!);
        await db().prayerRound.updateMany({ where: { id: row.id, audioKey: row.audioKey }, data: { audioKey: null } });
      }
      for (const row of voices) {
        await storage.remove(row.audioKey!);
        await db().prayerVoice.updateMany({ where: { id: row.id, audioKey: row.audioKey }, data: { audioKey: null } });
      }
    },
  };

  return {
    create,
    ...actions,
    async wall(input: PrayerWallInput): Promise<PrayerPage> {
      const at = now();
      const where = {
        ...activeWhere(at),
        prayerCount: { gte: input.minPrayerCount, lte: input.maxPrayerCount },
        ...(input.notPrayedToday ? { voices: { none: { participant: { accountId: input.viewerId } } } } : {}),
        request: {
          ...(input.saved ? { saves: { some: { userId: input.viewerId } } } : {}),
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
        repo().page({ viewerId: input.viewerId, where, page: input.page, pageSize: input.pageSize, sort: input.sort }),
        repo().count(where),
        repo().categories(where),
      ]);
      const contributedTo = rows.length
        ? await db().prayerVoice.findMany({
            where: {
              roundId: { in: rows.map((row) => row.id) },
              participant: { accountId: input.viewerId },
            },
            select: { roundId: true },
          })
        : [];
      const roundsPrayedIn = new Set(contributedTo.map((voice) => voice.roundId));
      return {
        items: rows.map((row) => view(row, input.viewerId, at, roundsPrayedIn.has(row.id))),
        categories: categories.map((row) => row.category).sort((a, b) => a.localeCompare(b)),
        total,
        page: input.page,
        pageSize: input.pageSize,
      };
    },

    async mine(input: { ownerId: string; page: number; pageSize: number; activeOnly?: boolean }): Promise<PrayerPage> {
      const at = now();
      const where = { ownerId: input.ownerId, ...(input.activeOnly ? { rounds: { some: activeWhere(at) } } : {}) };
      const [threads, total] = await Promise.all([
        db().prayerRequest.findMany({
          where,
          skip: (input.page - 1) * input.pageSize,
          take: input.pageSize,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            rounds: {
              orderBy: { number: "desc" },
              take: 1,
              include: withRequestPreview(input.ownerId),
            },
          },
        }),
        db().prayerRequest.count({ where }),
      ]);
      const rows = threads.flatMap((thread) => thread.rounds);
      const contributedTo = rows.length
        ? await db().prayerVoice.findMany({
            where: {
              roundId: { in: rows.map((row) => row.id) },
              participant: { accountId: input.ownerId },
            },
            select: { roundId: true },
          })
        : [];
      const roundsPrayedIn = new Set(contributedTo.map((voice) => voice.roundId));
      return {
        items: rows.map((row) =>
          view(row, input.ownerId, at, roundsPrayedIn.has(row.id)),
        ),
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
        items: rows.map((row) => historyView(row, at)),
        total,
        page: input.page,
        pageSize: input.pageSize,
      };
    },
  };
}

export type PrayerRequestService = ReturnType<typeof createPrayerRequestService>;

export default createPrayerRequestService({ db: getPrisma });
