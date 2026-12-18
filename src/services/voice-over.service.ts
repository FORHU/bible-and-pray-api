import { PrismaClient, ReportReason } from "@prisma/client";
import { S3Client } from "@aws-sdk/client-s3";
import path from "path";
import {
  AUDIO_STORAGE_DIR,
  VOICE_OVER_FLAG_THRESHOLD,
  VOICE_OVER_MAX_BYTES,
  VOICE_OVER_MAX_SECONDS,
} from "../config";
import {
  canonicalBooks,
  ChapterRef,
  findTranslationBook,
  offlineVoicesEnabled as defaultOfflineVoicesEnabled,
  ScriptureError,
  totalVerses,
  Verse,
} from "../models/bible.model";
import {
  audioUrl,
  contributorName,
  REPORT_DESCRIPTION_MAX,
  VOICE_OVER_LIMIT,
  VoiceOverErrors,
  VoiceOverView,
} from "../models/voice-over.model";
import { RECORDING_AGREEMENT, RecordingAgreementView } from "../models/recording-agreement";
import { offlineVoicesWithoutAgreement } from "../models/translations/offline-voices-rights";
import { voiceOverRepository, VoiceOverRow } from "../repositories/voice-over.repository";
import { InvalidAudioError, inspectAudio } from "../utils/audio.util";
import logger from "../utils/logger";
import { getPrisma } from "../utils/prisma";
import { ffmpegTranscoder, OFFLINE_AUDIO, sha256, Transcoder } from "../utils/transcode.util";
import { isUniqueViolation } from "../utils/prisma-errors";
import { FileStorage, LocalFileStorage } from "./audio-storage.service";
import { PendingUploadNotFoundError, S3FileStorage, S3PresignedUploadStorage, supportsPresignedUpload } from "./s3-audio-storage.service";
import { readChapter as defaultReadChapter } from "./bible.service";

const VERSE_RECORDINGS_PREFIX = "verse-recordings/";
/** Offline copies sit under their own prefix (S3) or folder (local storage). */
const OFFLINE_RECORDINGS_PREFIX = `${VERSE_RECORDINGS_PREFIX}offline/`;

/** Statuses whose recordings go into offline packs: flagged and under-review ones stay out. */
export const OFFLINE_STATUSES = ["active", "approved"] as const;

/** Failed attempts after which the retry job stops trying to make a recording's offline copy. */
export const OFFLINE_MAX_ATTEMPTS = 5;

/**
 * Which verse a Bible recording belongs to - the only thing the presigned-upload "pending" key
 * needs to know. Kept here, next to the feature that owns this shape, rather than in the generic
 * storage layer.
 */
export type VerseUpload = { userId: string; version: string; book: string; chapter: number; verse: number };

function pendingKey(ref: VerseUpload, id: string) {
  return `${VERSE_RECORDINGS_PREFIX}pending/${ref.userId}/${ref.version}/${ref.book}/${ref.chapter}/${ref.verse}/${id}`;
}

export type VoiceOverLimits = { maxBytes: number; minMs: number; maxMs: number };

type Deps = {
  db: () => PrismaClient;
  storage: FileStorage;
  readChapter: (ref: ChapterRef) => Promise<Verse[]>;
  limits?: Partial<VoiceOverLimits>;
  flagThreshold?: number;
  /** Where offline copies go. Defaults to [storage]. */
  offlineStorage?: FileStorage;
  /** Makes offline copies. Without one, none are made. */
  transcode?: Transcoder | null;
  /** The per-translation rights switch. */
  offlineVoicesEnabled?: (version: string) => boolean;
  /** The recording agreement readers accept before recording. Defaults to the current one. */
  agreement?: Pick<typeof RECORDING_AGREEMENT, "version" | "draft" | "title" | "body">;
  /** False lets offline copies through without the reader's agreement (testing only, see offlineVoicesWithoutAgreement). */
  requireAgreement?: boolean;
};

/** Many listeners may report at once; each report waits for the row lock on its voice-over. */
const txOptions = { maxWait: 10_000, timeout: 10_000 };

/**
 * Community voice-overs: one per verse (first come, first served) and one per user per book.
 * Both rules are unique constraints in the database, so they hold under any concurrency; the
 * checks before inserting only make the common case answer with the right message early.
 */
export function createVoiceOverService({
  db,
  storage,
  readChapter,
  limits: given = {},
  flagThreshold = VOICE_OVER_FLAG_THRESHOLD,
  offlineStorage = storage,
  transcode = null,
  offlineVoicesEnabled = defaultOfflineVoicesEnabled,
  agreement = RECORDING_AGREEMENT,
  requireAgreement = !offlineVoicesWithoutAgreement(process.env),
}: Deps) {
  const limits: VoiceOverLimits = {
    maxBytes: VOICE_OVER_MAX_BYTES,
    minMs: 1000,
    maxMs: VOICE_OVER_MAX_SECONDS * 1000,
    ...given,
  };
  const repo = () => voiceOverRepository(db());

  const view = (row: VoiceOverRow, viewerId?: string, reportedByMe = false): VoiceOverView => ({
    id: row.id,
    version: row.version,
    book: row.bookId,
    chapter: row.chapter,
    verse: row.verse,
    status: row.status,
    durationMs: row.durationMs,
    createdAt: row.createdAt.toISOString(),
    audioUrl: audioUrl(row.id),
    contributor: { id: row.user.id, name: contributorName(row.user.displayName) },
    mine: row.userId === viewerId,
    reportedByMe,
  });

  function checkAudio(audio: Buffer) {
    if (audio.length > limits.maxBytes) throw VoiceOverErrors.audioTooLarge();
    let info;
    try {
      info = inspectAudio(audio);
    } catch (error) {
      if (error instanceof InvalidAudioError) throw VoiceOverErrors.invalidAudio(error.message);
      throw error;
    }
    if (info.durationMs < limits.minMs) throw VoiceOverErrors.audioTooShort(limits.minMs);
    // Half a second of slack: recorders stop a few frames after the limit.
    if (info.durationMs > limits.maxMs + 500) throw VoiceOverErrors.audioTooLong(limits.maxMs);
    return info;
  }

  async function checkVerse(ref: ChapterRef & { verse: number }) {
    const book = findTranslationBook(ref.version, ref.book);
    if (!book || ref.chapter > book.chapters) throw VoiceOverErrors.verseNotFound();
    let verses: Verse[];
    try {
      verses = await readChapter({ version: ref.version, book: ref.book, chapter: ref.chapter });
    } catch (error) {
      if (error instanceof ScriptureError && error.status === 404) throw VoiceOverErrors.verseNotFound();
      throw error;
    }
    if (!verses.some(v => v.verse === ref.verse)) throw VoiceOverErrors.verseNotFound();
  }

  async function checkAvailable(ref: VerseUpload) {
    await checkVerse(ref);
    if (await repo().liveInBook(ref.userId, ref.book)) throw VoiceOverErrors.bookLimit();
    if (await repo().liveAtVerse({ version: ref.version, bookId: ref.book, chapter: ref.chapter, verse: ref.verse })) throw VoiceOverErrors.verseTaken();
  }

  /**
   * Makes and records [row]'s compressed offline copy. Never throws: a failure is counted and the
   * retry job tries again later, so a recording goes live whether or not its copy could be made.
   */
  async function makeOfflineCopy(row: VoiceOverRow, original?: Buffer) {
    if (!transcode || row.offlineKey) return false;
    let hash = row.sha256 ?? undefined;
    let savedKey: string | undefined;
    try {
      const audio = original ?? (await storage.read(row.audioKey));
      hash ??= sha256(audio);
      const copy = await transcode(audio, row.mimeType === "audio/wav" ? "wav" : "m4a");
      savedKey = await offlineStorage.save(copy, { contentType: OFFLINE_AUDIO.mimeType, extension: OFFLINE_AUDIO.extension });
      const recorded = await repo().setOffline(row.id, {
        sha256: hash,
        offlineKey: savedKey,
        offlineMimeType: OFFLINE_AUDIO.mimeType,
        offlineSizeBytes: copy.length,
        offlineSha256: sha256(copy),
      });
      // Another worker recorded its copy first: keep that one.
      if (!recorded) await offlineStorage.remove(savedKey).catch(() => undefined);
      return recorded;
    } catch (error) {
      if (savedKey) await offlineStorage.remove(savedKey).catch(() => undefined);
      logger.warn("Offline copy of a voice-over failed", { voiceOverId: row.id, error: error instanceof Error ? error.message : String(error) });
      await repo().offlineFailed(row.id, hash).catch(() => undefined);
      return false;
    }
  }

  /** Whether [userId] has accepted the current recording agreement and not withdrawn it. */
  async function hasAgreed(userId: string) {
    const row = await repo().agreement(userId, agreement.version);
    return !!row && !row.withdrawnAt;
  }

  async function agreementView(userId: string): Promise<RecordingAgreementView> {
    const row = await repo().agreement(userId, agreement.version);
    const accepted = !!row && !row.withdrawnAt;
    return {
      version: agreement.version,
      draft: agreement.draft,
      title: agreement.title,
      body: agreement.body,
      accepted,
      acceptedAt: accepted ? row.acceptedAt.toISOString() : null,
    };
  }

  async function submit(input: VerseUpload & { audio: Buffer }, id?: string) {
    const { userId, version, book, chapter, verse, audio } = input;
    if (!findTranslationBook(version, book)) throw VoiceOverErrors.verseNotFound();
    const info = checkAudio(audio);
    await checkAvailable(input);
    const position = { version, bookId: book, chapter, verse };

    const audioKey = await storage.save(audio, { contentType: info.mimeType, extension: info.format });
    try {
      const row = await repo().create({
        id,
        userId,
        ...position,
        audioKey,
        mimeType: info.mimeType,
        sizeBytes: audio.length,
        durationMs: info.durationMs,
        sha256: sha256(audio),
      });
      await makeOfflineCopy(row, audio);
      return view(row, userId);
    } catch (error) {
      await storage.remove(audioKey).catch(() => undefined);
      if (!isUniqueViolation(error)) throw error;
      // Someone got there first: say which rule it was.
      throw (await repo().liveInBook(userId, book)) ? VoiceOverErrors.bookLimit() : VoiceOverErrors.verseTaken();
    }
  }

  return {
    submit,

    /** The current recording agreement, and whether [userId] has accepted it. */
    agreement: agreementView,

    /**
     * Records that [userId] accepted agreement [version]. Refuses any version but the current one,
     * so an app that showed older wording cannot record it as agreement to the new.
     */
    async acceptAgreement(userId: string, version: string) {
      if (version !== agreement.version) throw VoiceOverErrors.agreementOutdated();
      await repo().acceptAgreement(userId, agreement.version);
      return agreementView(userId);
    },

    /** Withdraws [userId]'s acceptance: their recordings leave offline downloads, and keep streaming. */
    async withdrawAgreement(userId: string) {
      await repo().withdrawAgreement(userId, agreement.version);
      return agreementView(userId);
    },

    async prepare(ref: VerseUpload) {
      if (!supportsPresignedUpload<VerseUpload>(storage)) return { method: "api" };
      await checkAvailable(ref);
      return storage.prepare(ref, limits.maxBytes);
    },

    async complete(ref: VerseUpload, uploadId: string) {
      if (!supportsPresignedUpload<VerseUpload>(storage) || !findTranslationBook(ref.version, ref.book)) {
        throw VoiceOverErrors.invalidAudio("Unknown upload.");
      }
      const completed = async () => {
        const row = await repo().find(uploadId);
        if (row?.live && row.userId === ref.userId && row.version === ref.version && row.bookId === ref.book
          && row.chapter === ref.chapter && row.verse === ref.verse) return view(row, ref.userId);
      };
      const existing = await completed();
      if (existing) return existing;
      try {
        const audio = await storage.readPending(ref, uploadId, limits.maxBytes);
        const recording = await submit({ ...ref, audio }, uploadId);
        await storage.discardPending(ref, uploadId).catch(() => undefined);
        return recording;
      } catch (error) {
        const concurrent = await completed();
        if (concurrent) return concurrent;
        if (error instanceof PendingUploadNotFoundError) throw VoiceOverErrors.invalidAudio(error.message);
        throw error;
      }
    },

    async listChapter(input: { version: string; book: string; chapter: number; viewerId?: string }) {
      const rows = await repo().chapter({ version: input.version, bookId: input.book, chapter: input.chapter }, input.viewerId);
      return rows.map(row => view(row, input.viewerId, row.reports.length > 0));
    },

    /** Your voice-overs, removed ones included so you can see what happened to them. */
    async mine(userId: string) {
      const [rows, used] = await Promise.all([repo().byUser(userId), repo().countLive(userId)]);
      return { limit: VOICE_OVER_LIMIT, used, items: rows.map(row => view(row, userId)) };
    },

    async report(input: { voiceOverId: string; reporterId: string; reason: ReportReason; description?: string | null }) {
      const description = input.reason === "other" ? input.description?.trim().slice(0, REPORT_DESCRIPTION_MAX) || null : null;
      try {
        return await db().$transaction(async tx => {
          const r = voiceOverRepository(tx);
          const target = await r.find(input.voiceOverId);
          if (!target || target.status === "removed") throw VoiceOverErrors.voiceOverNotFound();
          if (target.userId === input.reporterId) throw VoiceOverErrors.ownVoiceOver();

          await r.addReport({ voiceOverId: target.id, reporterId: input.reporterId, reason: input.reason, description });
          // The increment locks the row, so concurrent reports count one after another.
          const counted = await r.incrementReports(target.id);
          let status = counted.status;
          if (counted.reportCount >= flagThreshold && status === "active") {
            // Only the report that moves it from active flags it, however many arrive at once.
            if (await r.transition(target.id, ["active"], "flagged", { flaggedAt: new Date() })) {
              await r.logAction({ voiceOverId: target.id, actorId: null, action: "flagged", note: `Reached ${counted.reportCount} reports.` });
              status = "flagged";
            }
          }
          return { reportCount: counted.reportCount, status };
        }, txOptions);
      } catch (error) {
        if (isUniqueViolation(error)) throw VoiceOverErrors.alreadyReported();
        throw error;
      }
    },

    /**
     * The file to stream, or null when there is no such voice-over or it was removed. The offline
     * variant is the compressed copy, and only for recordings that go into offline packs: its
     * translation's rights switch is on, it is active or approved, its reader accepted the current
     * recording agreement, and its copy has been made.
     */
    async audio(id: string, variant: "original" | "offline" = "original") {
      const row = await repo().find(id);
      if (!row || row.status === "removed") return null;
      if (variant === "original") return { ...storage.locate(row.audioKey), size: row.sizeBytes, mimeType: row.mimeType };
      const included = (OFFLINE_STATUSES as readonly string[]).includes(row.status) && offlineVoicesEnabled(row.version);
      if (!included || !row.offlineKey || !row.offlineMimeType || row.offlineSizeBytes == null) return null;
      if (requireAgreement && !(await hasAgreed(row.userId))) return null;
      return { ...offlineStorage.locate(row.offlineKey), size: row.offlineSizeBytes, mimeType: row.offlineMimeType };
    },

    /**
     * Makes offline copies that are missing: recordings saved before offline copies existed, and
     * ones whose copy failed. Run by the retry job and the backfill script.
     */
    async makeMissingOfflineCopies({ limit = 20, maxAttempts = OFFLINE_MAX_ATTEMPTS } = {}) {
      if (!transcode) return { attempted: 0, made: 0 };
      const rows = await repo().needingOffline(limit, maxAttempts);
      let made = 0;
      for (const row of rows) if (await makeOfflineCopy(row)) made++;
      return { attempted: rows.length, made };
    },

    async progress(version: string) {
      const counts = new Map((await repo().voicedPerBook(version)).map(g => [g.bookId, g._count._all]));
      const books = canonicalBooks.map(b => ({ id: b.id, verses: b.verses, voiced: counts.get(b.id) ?? 0 }));
      return { version, totalVerses, voicedVerses: books.reduce((sum, b) => sum + b.voiced, 0), books };
    },
  };
}

export type VoiceOverService = ReturnType<typeof createVoiceOverService>;

const localStorage = new LocalFileStorage(AUDIO_STORAGE_DIR);
const localOfflineStorage = new LocalFileStorage(path.join(AUDIO_STORAGE_DIR, "offline"));
const bucket = process.env.AUDIO_S3_BUCKET?.trim();
const s3 = bucket ? new S3Client({}) : null;

export default createVoiceOverService({
  db: getPrisma,
  storage: bucket && s3
    ? new S3PresignedUploadStorage<VerseUpload>(bucket, s3, localStorage, VERSE_RECORDINGS_PREFIX, pendingKey)
    : localStorage,
  offlineStorage: bucket && s3 ? new S3FileStorage(bucket, s3, localOfflineStorage, OFFLINE_RECORDINGS_PREFIX) : localOfflineStorage,
  transcode: ffmpegTranscoder(),
  readChapter: defaultReadChapter,
});
