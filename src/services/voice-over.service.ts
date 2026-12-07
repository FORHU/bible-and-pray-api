import { PrismaClient, ReportReason } from "@prisma/client";
import { S3Client } from "@aws-sdk/client-s3";
import {
  AUDIO_STORAGE_DIR,
  VOICE_OVER_FLAG_THRESHOLD,
  VOICE_OVER_MAX_BYTES,
  VOICE_OVER_MAX_SECONDS,
} from "../config";
import { canonicalBooks, ChapterRef, findTranslationBook, ScriptureError, totalVerses, Verse } from "../models/bible.model";
import {
  audioUrl,
  contributorName,
  REPORT_DESCRIPTION_MAX,
  VOICE_OVER_LIMIT,
  VoiceOverErrors,
  VoiceOverView,
} from "../models/voice-over.model";
import { voiceOverRepository, VoiceOverRow } from "../repositories/voice-over.repository";
import { InvalidAudioError, inspectAudio } from "../utils/audio.util";
import { getPrisma } from "../utils/prisma";
import { isUniqueViolation } from "../utils/prisma-errors";
import { FileStorage, LocalFileStorage } from "./audio-storage.service";
import { PendingUploadNotFoundError, S3PresignedUploadStorage, supportsPresignedUpload } from "./s3-audio-storage.service";
import { readChapter as defaultReadChapter } from "./bible.service";

const VERSE_RECORDINGS_PREFIX = "verse-recordings/";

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
};

/** Many listeners may report at once; each report waits for the row lock on its voice-over. */
const txOptions = { maxWait: 10_000, timeout: 10_000 };

/**
 * Community voice-overs: one per verse (first come, first served) and one per user per book.
 * Both rules are unique constraints in the database, so they hold under any concurrency; the
 * checks before inserting only make the common case answer with the right message early.
 */
export function createVoiceOverService({ db, storage, readChapter, limits: given = {}, flagThreshold = VOICE_OVER_FLAG_THRESHOLD }: Deps) {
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
      });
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

    /** The file to stream, or null when there is no such voice-over or it was removed. */
    async audio(id: string) {
      const row = await repo().find(id);
      if (!row || row.status === "removed") return null;
      return { ...storage.locate(row.audioKey), size: row.sizeBytes, mimeType: row.mimeType };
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
const bucket = process.env.AUDIO_S3_BUCKET?.trim();

export default createVoiceOverService({
  db: getPrisma,
  storage: bucket
    ? new S3PresignedUploadStorage<VerseUpload>(bucket, new S3Client({}), localStorage, VERSE_RECORDINGS_PREFIX, pendingKey)
    : localStorage,
  readChapter: defaultReadChapter,
});
