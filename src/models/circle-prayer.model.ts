import type { CirclePrayerRequestStatus } from "@prisma/client";

export const CIRCLE_PRAYER_TITLE_MAX = 400;
export const CIRCLE_PRAYER_PAGE_SIZE_MAX = 50;
export const CIRCLE_PRAYER_PAGE_SIZE_DEFAULT = 20;

export type CirclePrayerRequestView = {
  id: string;
  circleId: string;
  authorId: string;
  authorName: string;
  title: string;
  status: CirclePrayerRequestStatus;
  createdAt: string;
  answeredAt: string | null;
  prayedCount: number;
  prayedByMe: boolean;
  savedByMe: boolean;
  mine: boolean;
};

export type CirclePrayerPage = {
  items: CirclePrayerRequestView[];
  total: number;
  page: number;
  pageSize: number;
};

/** A business-rule violation specific to the Circle prayer board. */
export class CirclePrayerError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CirclePrayerError";
  }
}

export const CirclePrayerErrors = {
  requestNotFound: () =>
    new CirclePrayerError(
      404,
      "circle_prayer_request_not_found",
      "This prayer request is not part of this Circle.",
    ),
  ownRequest: () =>
    new CirclePrayerError(
      403,
      "circle_prayer_own_request",
      "You cannot pray for your own request.",
    ),
  notAuthor: () =>
    new CirclePrayerError(
      403,
      "circle_prayer_not_author",
      "Only this request's author can mark it answered.",
    ),
};
