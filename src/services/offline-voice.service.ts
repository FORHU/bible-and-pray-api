import crypto from "crypto";
import { PrismaClient } from "@prisma/client";
import { findTranslation, offlineVoicesEnabled as defaultOfflineVoicesEnabled } from "../models/bible.model";
import { RECORDING_AGREEMENT } from "../models/recording-agreement";
import { offlineVoicesWithoutAgreement } from "../models/translations/offline-voices-rights";
import { StoreErrors } from "../models/store.model";
import { audioUrl, contributorName } from "../models/voice-over.model";
import { voiceOverRepository } from "../repositories/voice-over.repository";
import { getPrisma } from "../utils/prisma";
import { OFFLINE_STATUSES } from "./voice-over.service";

type Deps = {
  db: () => PrismaClient;
  /** The per-translation rights switch (see offline-voices-rights.ts). */
  offlineVoicesEnabled?: (version: string) => boolean;
  /** The recording agreement readers must have accepted for their recordings to go offline. */
  agreementVersion?: string;
  /** False leaves the agreement out (testing only, see offlineVoicesWithoutAgreement). */
  requireAgreement?: boolean;
};

export type VoiceManifestItem = {
  id: string;
  chapter: number;
  verse: number;
  durationMs: number;
  sizeBytes: number;
  sha256: string;
  mimeType: string;
  contributorName: string;
  /** The compressed copy, through the public audio route: it redirects to a short-lived link. */
  audioUrl: string;
};

/**
 * Offline voices: the manifest of a book's voice files, free for every signed-in reader (no
 * purchase needed; the translation's rights switch still decides). The files
 * themselves come through the public audio route with `?variant=offline`, as streaming does.
 */
export function createOfflineVoiceService({
  db,
  offlineVoicesEnabled = defaultOfflineVoicesEnabled,
  agreementVersion = RECORDING_AGREEMENT.version,
  requireAgreement = !offlineVoicesWithoutAgreement(process.env),
}: Deps) {
  return {
    /**
     * Every live recording of [bookId] in [version] that goes into offline packs (its reader
     * accepted the current recording agreement) and whose compressed copy is ready. `revision` changes whenever the list, a file or a name changes.
     */
    async manifest(bookId: string, version: string) {
      const translation = findTranslation(version);
      const book = translation?.books.find(b => b.id === bookId);
      if (!translation || !book) throw StoreErrors.bookNotFound();
      if (!offlineVoicesEnabled(version)) throw StoreErrors.offlineVoicesUnavailable();

      const rows = await voiceOverRepository(db()).offlineBook({ version, bookId }, [...OFFLINE_STATUSES], requireAgreement ? agreementVersion : null);
      const items: VoiceManifestItem[] = [];
      let pending = 0;
      for (const row of rows) {
        if (!row.offlineKey || !row.offlineSha256 || row.offlineSizeBytes == null || !row.offlineMimeType) {
          pending++;
          continue;
        }
        items.push({
          id: row.id,
          chapter: row.chapter,
          verse: row.verse,
          durationMs: row.durationMs,
          sizeBytes: row.offlineSizeBytes,
          sha256: row.offlineSha256,
          mimeType: row.offlineMimeType,
          contributorName: contributorName(row.user.displayName),
          audioUrl: `${audioUrl(row.id)}?variant=offline`,
        });
      }
      const revision = crypto
        .createHash("sha256")
        .update(JSON.stringify(items.map(i => [i.id, i.sha256, i.contributorName])))
        .digest("hex")
        .slice(0, 32);

      return {
        format: "biblenprayer.voices.v1",
        translation: { id: translation.id, name: translation.name, abbreviation: translation.abbreviation, attribution: translation.attribution },
        book: { id: book.id, name: book.name, chapters: book.chapters },
        revision,
        totalBytes: items.reduce((sum, i) => sum + i.sizeBytes, 0),
        /** Recordings that will join the pack once their compressed copy is made. */
        pending,
        items,
      };
    },

    /** Records a manifest handed out, for rights reporting and to spot abuse. */
    async logFetch(entry: { userId: string; version: string; bookId: string; items: number }) {
      await voiceOverRepository(db()).logManifestFetch(entry);
    },
  };
}

export type OfflineVoiceService = ReturnType<typeof createOfflineVoiceService>;

export default createOfflineVoiceService({ db: getPrisma });
