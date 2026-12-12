import type { CircleActivityKind } from "@prisma/client";

export const CIRCLE_ACTIVITY_PAGE_SIZE_MAX = 50;
export const CIRCLE_ACTIVITY_PAGE_SIZE_DEFAULT = 20;

export type CircleActivityView = {
  id: string;
  circleId: string;
  kind: CircleActivityKind;
  actorId: string;
  actorName: string;
  requestId: string | null;
  message: string;
  createdAt: string;
};

export type CircleActivityPage = {
  items: CircleActivityView[];
  total: number;
  page: number;
  pageSize: number;
};
