import type { PrayerRequestKind, PrayerRoundStatus } from "@prisma/client";

export const prayerSorts = ["newest", "endingSoon"] as const;

export const PRAYER_TITLE_MAX = 60;
export const PRAYER_TEXT_MAX = 400;
export const PRAYER_CATEGORY_MAX = 60;
export const PRAYER_PAGE_SIZE_MAX = 50;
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
  prayerCount: 0;
  full: false;
  saved: false;
  prayedToday: false;
  requestAudioUrl: null;
  requestDurationMs: null;
  prayers: [];
};

export type PrayerPage = {
  items: PrayerRequestView[];
  categories: string[];
  total: number;
  page: number;
  pageSize: number;
};

/**
 * R1 has no voice prayers, participant records, answered state, or Pray Again. These fields
 * nevertheless make its retained request and round data truthful and directly consumable by the
 * existing mobile History parser.
 */
export type PrayerHistoryRound = {
  id: string;
  roundNumber: number;
  startedAt: string;
  expiresAt: string;
  status: PrayerRoundStatus;
  prayerCount: 0;
  answeredAt: null;
  prayers: [];
};

export type PrayerHistoryEntry = {
  id: string;
  title: string;
  category: string;
  kind: PrayerRequestKind;
  text: string;
  anonymous: boolean;
  createdAt: string;
  people: 0;
  prayerIds: [];
  answered: false;
  postedToday: false;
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
