import { IANAZone } from "luxon";

/** Reading reminders start at these local times; each user can change them. */
export const DEFAULT_MORNING_TIME = "07:00";
export const DEFAULT_EVENING_TIME = "20:00";

/** Prayer notifications are held between these local hours and sent as one summary at the end. */
export const QUIET_HOURS_START = 22;
export const QUIET_HOURS_END = 7;

/** After one prayer notification for a request, the next waits at least this long. */
export const PRAYER_SUMMARY_INTERVAL_MS = 30 * 60_000;

/** A reminder more than this late (the server was down) is skipped rather than sent. */
export const REMINDER_LATE_LIMIT_MS = 30 * 60_000;

/** Prayer notifications still waiting after this long are dropped: they would only confuse. */
export const PRAYER_NOTIFICATION_MAX_AGE_MS = 3 * 24 * 60 * 60_000;

/** A phone that has not checked in for this long is forgotten. */
export const DEVICE_TOKEN_MAX_IDLE_MS = 60 * 24 * 60 * 60_000;

/** Sent and skipped prayer notifications are kept this long for the 30-minute rule, then deleted. */
export const SENT_NOTIFICATION_RETENTION_MS = 30 * 24 * 60 * 60_000;

export const NOTIFICATION_LOCALES = ["en", "es", "ja", "ko", "tl"] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];

/** Android notification channels; the app creates them with the same ids. */
export const READING_CHANNEL = "reading_reminders";
export const PRAYER_CHANNEL = "prayer_updates";

export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

export const isValidTimeZone = (zone: string) => IANAZone.isValidZone(zone);

/** "es-MX", "es_MX" and "ES" all read as "es"; anything not supported reads as English. */
export function notificationLocale(
  raw: string | null | undefined,
): NotificationLocale {
  const base = (raw ?? "").trim().toLowerCase().split(/[-_]/)[0];
  if (base === "fil") return "tl";
  return (NOTIFICATION_LOCALES as readonly string[]).includes(base)
    ? (base as NotificationLocale)
    : "en";
}

export type NotificationSettingsView = {
  timeZone: string;
  morningEnabled: boolean;
  morningTime: string;
  eveningEnabled: boolean;
  eveningTime: string;
  prayerEnabled: boolean;
  /** Whether the app already showed the one-time "turn on reminders?" prompt. */
  reminderPrompted: boolean;
};

export type NotificationSettingsChange = Partial<
  Omit<NotificationSettingsView, "reminderPrompted">
> & {
  reminderPrompted?: true;
};

/** What a push carries. Data values are strings, as FCM requires. */
export type PushMessage = {
  title: string;
  body: string;
  data: Record<string, string>;
  channelId: string;
  /** Same tag replaces the older notification in the tray. */
  tag?: string;
};

/** A business-rule violation in the notifications API. */
export class NotificationError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "NotificationError";
  }
}

type Catalog = {
  morningTitle: string;
  morningBody: string;
  eveningTitle: string;
  eveningBody: string;
  someone: string;
  prayedOneTitle: (name: string) => string;
  prayedOneBody: string;
  prayedManyTitle: (count: number) => string;
  prayedManyBody: (name: string, others: number) => string;
};

/**
 * The notification text. A request's title or text never appears here: it can be personal and a
 * notification shows on the lock screen. The non-English lines need a native speaker's check.
 */
const catalogs: Record<NotificationLocale, Catalog> = {
  en: {
    morningTitle: "Morning reading",
    morningBody: "Start your day with a chapter.",
    eveningTitle: "Evening reading",
    eveningBody: "End your day with a chapter.",
    someone: "Someone",
    prayedOneTitle: (name) => `${name} prayed for your request`,
    prayedOneBody: "Open Bible and Pray to see it.",
    prayedManyTitle: (count) => `${count} people prayed for your request`,
    prayedManyBody: (name, others) =>
      `${name} and ${others} ${others === 1 ? "other" : "others"} prayed for you.`,
  },
  es: {
    morningTitle: "Lectura de la mañana",
    morningBody: "Empieza tu día con un capítulo.",
    eveningTitle: "Lectura de la noche",
    eveningBody: "Termina tu día con un capítulo.",
    someone: "Alguien",
    prayedOneTitle: (name) => `${name} oró por tu petición`,
    prayedOneBody: "Abre Bible and Pray para verla.",
    prayedManyTitle: (count) => `${count} personas oraron por tu petición`,
    prayedManyBody: (name, others) =>
      `${name} y ${others} ${others === 1 ? "persona más" : "personas más"} oraron por ti.`,
  },
  ja: {
    morningTitle: "朝の聖書通読",
    morningBody: "1章から一日を始めましょう。",
    eveningTitle: "夜の聖書通読",
    eveningBody: "1章で一日を締めくくりましょう。",
    someone: "誰か",
    prayedOneTitle: (name) =>
      `${name}さんがあなたのリクエストのために祈りました`,
    prayedOneBody: "Bible and Prayを開いて確認しましょう。",
    prayedManyTitle: (count) =>
      `${count}人があなたのリクエストのために祈りました`,
    prayedManyBody: (name, others) =>
      `${name}さんほか${others}人があなたのために祈りました。`,
  },
  ko: {
    morningTitle: "아침 말씀 읽기",
    morningBody: "한 장으로 하루를 시작하세요.",
    eveningTitle: "저녁 말씀 읽기",
    eveningBody: "한 장으로 하루를 마무리하세요.",
    someone: "누군가",
    prayedOneTitle: (name) => `${name}님이 기도 제목을 위해 기도했어요`,
    prayedOneBody: "Bible and Pray에서 확인하세요.",
    prayedManyTitle: (count) => `${count}명이 기도 제목을 위해 기도했어요`,
    prayedManyBody: (name, others) =>
      `${name}님 외 ${others}명이 당신을 위해 기도했어요.`,
  },
  tl: {
    morningTitle: "Pagbasa sa umaga",
    morningBody: "Simulan ang araw mo sa isang kabanata.",
    eveningTitle: "Pagbasa sa gabi",
    eveningBody: "Tapusin ang araw mo sa isang kabanata.",
    someone: "May isang tao",
    prayedOneTitle: (name) => `Ipinanalangin ni ${name} ang iyong kahilingan`,
    prayedOneBody: "Buksan ang Bible and Pray para makita ito.",
    prayedManyTitle: (count) =>
      `${count} tao ang nanalangin para sa iyong kahilingan`,
    prayedManyBody: (name, others) =>
      `Nanalangin para sa iyo si ${name} at ${others} pa.`,
  },
};

export type LastChapter = {
  version: string;
  bookId: string;
  chapter: number;
} | null;

/** A reading reminder; the tap opens the chapter read last, or the Bible tab. */
export function reminderMessage(
  kind: "morning" | "evening",
  locale: NotificationLocale,
  last: LastChapter,
): PushMessage {
  const text = catalogs[locale];
  const data: Record<string, string> = { type: "reading", reminder: kind };
  if (last)
    Object.assign(data, {
      version: last.version,
      book: last.bookId,
      chapter: String(last.chapter),
    });
  return {
    title: kind === "morning" ? text.morningTitle : text.eveningTitle,
    body: kind === "morning" ? text.morningBody : text.eveningBody,
    data,
    channelId: READING_CHANNEL,
    tag: "reading-reminder",
  };
}

/**
 * "Ana prayed for your request" for one prayer; "3 people prayed for your request" with the
 * newest name for several. `count` counts the prayers in this notification only.
 */
export function prayerMessage(
  locale: NotificationLocale,
  input: {
    kind: "prayer_wall" | "circle_prayer";
    requestId: string;
    circleId: string | null;
    actorName: string | null;
    count: number;
  },
): PushMessage {
  const text = catalogs[locale];
  const name = input.actorName?.trim() || text.someone;
  const data: Record<string, string> = {
    type: input.kind === "circle_prayer" ? "circle_prayer" : "prayer",
    requestId: input.requestId,
  };
  if (input.circleId) data.circleId = input.circleId;
  return {
    title:
      input.count > 1
        ? text.prayedManyTitle(input.count)
        : text.prayedOneTitle(name),
    body:
      input.count > 1
        ? text.prayedManyBody(name, input.count - 1)
        : text.prayedOneBody,
    data,
    channelId: PRAYER_CHANNEL,
    tag: `prayer-${input.requestId}`,
  };
}
