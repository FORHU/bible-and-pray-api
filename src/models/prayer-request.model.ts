import type { PrayerRequestKind, PrayerRoundStatus } from "@prisma/client";

export const prayerSorts = ["newest", "endingSoon"] as const;

export const PRAYER_TITLE_MAX = 60;
export const PRAYER_TEXT_MAX = 400;
export const PRAYER_CATEGORY_MAX = 60;
export const PRAYER_PAGE_SIZE_MAX = 50;
export const PRAYER_VOICE_PREVIEW_SIZE = 8;
export const MAX_OPEN_PRAYER_REQUESTS = 3;

export type PrayerSort = (typeof prayerSorts)[number];

export type PrayerRequestView = {
  id: string;
  roundId: string;
  roundNumber: number;
  title: string;
  category: string;
  kind: PrayerRequestKind;
  text: string | null;
  anonymous: boolean;
  isMine: boolean;
  requester: { name: string; location: string };
  createdAt: string;
  day: string;
  dayStartedAt: string;
  expiresAt: string;
  status: PrayerRoundStatus;
  prayerCount: number;
  full: boolean;
  saved: boolean;
  prayedToday: boolean;
  requestAudioUrl: string | null;
  requestDurationMs: number | null;
  prayers: PrayerVoiceView[];
};

export type PrayerPage = {
  items: PrayerRequestView[];
  categories: string[];
  total: number;
  page: number;
  pageSize: number;
};

export type PrayerVoicePage = {
  items: PrayerVoiceView[];
  total: number;
  page: number;
  pageSize: number;
};

export type PrayerVoiceView = {
  id: string;
  requestId: string;
  roundId: string;
  contributor: { id: string | null; name: string };
  responder: { name: string; location: string };
  durationMs: number;
  mimeType: string;
  createdAt: string;
  audioExpiresAt: string;
  audioAvailable: boolean;
  audioUrl: string | null;
  mine: boolean;
  transcript: null;
};

export type PrayerHistoryRound = {
  id: string;
  roundNumber: number;
  startedAt: string;
  expiresAt: string;
  status: PrayerRoundStatus;
  prayerCount: number;
  answeredAt: string | null;
  prayers: PrayerVoiceView[];
};

export type PrayerHistoryEntry = {
  id: string;
  title: string;
  category: string;
  kind: PrayerRequestKind;
  text: string | null;
  anonymous: boolean;
  createdAt: string;
  people: number;
  prayerIds: string[];
  answered: boolean;
  postedToday: boolean;
  rounds: PrayerHistoryRound[];
};

export type PrayerHistoryPage = {
  items: PrayerHistoryEntry[];
  total: number;
  page: number;
  pageSize: number;
};

/** A business-rule violation that can be returned to the API caller. */
export class PrayerRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const PrayerRequestErrors = {
  openLimit: () =>
    new PrayerRequestError(
      409,
      "open_request_limit",
      `You can have up to ${MAX_OPEN_PRAYER_REQUESTS} open prayer requests.`,
    ),
};
