import type { ReportReason, VoiceOverStatus } from "@prisma/client";
import { canonicalBooks } from "./bible.model";

/** One voice-over per book, so at most one per canonical book. */
export const VOICE_OVER_LIMIT = canonicalBooks.length;

export const reportReasons: ReportReason[] = ["profanity", "unclear", "wrong_verse", "inappropriate", "other"];

export const REPORT_DESCRIPTION_MAX = 500;

/** A rule a voice-over request broke. `message` is shown to the user as is. */
export class VoiceOverError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const VoiceOverErrors = {
  verseNotFound: () => new VoiceOverError(404, "not_found", "Verse not found."),
  voiceOverNotFound: () => new VoiceOverError(404, "not_found", "Voice-over not found."),
  verseTaken: () => new VoiceOverError(409, "verse_taken", "This verse already has a voice-over contributed by another user."),
  bookLimit: () => new VoiceOverError(409, "book_limit", "You have already contributed a voice-over for this book."),
  invalidAudio: (detail?: string) =>
    new VoiceOverError(400, "invalid_audio", detail ?? "The recording is not a valid WAV or M4A audio file."),
  audioTooShort: (minMs: number) =>
    new VoiceOverError(400, "audio_too_short", `The recording is too short. Record at least ${minMs / 1000} second.`),
  audioTooLong: (maxMs: number) =>
    new VoiceOverError(400, "audio_too_long", `The recording is too long. A verse can be up to ${maxMs / 1000} seconds.`),
  audioTooLarge: () => new VoiceOverError(413, "audio_too_large", "The recording file is too large."),
  alreadyReported: () => new VoiceOverError(409, "already_reported", "You have already reported this voice-over."),
  ownVoiceOver: () => new VoiceOverError(403, "own_voice_over", "You cannot report your own voice-over."),
  agreementOutdated: () =>
    new VoiceOverError(409, "agreement_outdated", "The recording agreement has changed. Read the new one and agree again."),
  invalidTransition: (status: VoiceOverStatus) =>
    new VoiceOverError(409, "invalid_transition", `This voice-over is ${status.replace("_", " ")} and cannot change that way.`),
};

/** A voice-over as clients see it. Contributors are shown by display name only, never by email. */
export type VoiceOverView = {
  id: string;
  version: string;
  book: string;
  chapter: number;
  verse: number;
  status: VoiceOverStatus;
  durationMs: number;
  createdAt: string;
  audioUrl: string;
  contributor: { id: string; name: string };
  mine: boolean;
  reportedByMe: boolean;
};

export const contributorName = (displayName: string | null) => displayName?.trim() || "A reader";

export const audioUrl = (id: string) => `/v1/voice-overs/${id}/audio`;
