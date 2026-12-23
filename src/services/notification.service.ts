import {
  DevicePlatform,
  NotificationSettings,
  PrismaClient,
} from "@prisma/client";
import { DateTime } from "luxon";
import {
  DEFAULT_EVENING_TIME,
  DEFAULT_MORNING_TIME,
  DEVICE_TOKEN_MAX_IDLE_MS,
  LastChapter,
  NotificationError,
  notificationLocale,
  NotificationSettingsChange,
  NotificationSettingsView,
  PRAYER_NOTIFICATION_MAX_AGE_MS,
  PRAYER_SUMMARY_INTERVAL_MS,
  prayerMessage,
  PushMessage,
  QUIET_HOURS_END,
  QUIET_HOURS_START,
  reminderMessage,
  REMINDER_LATE_LIMIT_MS,
  SENT_NOTIFICATION_RETENTION_MS,
  isValidTimeZone,
} from "../models/notification.model";
import { getPrisma } from "../utils/prisma";
import { disabledPushSender, PushSender } from "./push-sender.service";

type Deps = {
  db: () => PrismaClient;
  sender?: () => PushSender;
  now?: () => Date;
};

const DEFAULT_ZONE = "UTC";
const BATCH = 500;

/** The next time the local wall clock in [zone] reads [time] ("HH:mm"), strictly after [after]. */
export function nextLocalTime(time: string, zone: string, after: Date): Date {
  const [hour, minute] = time.split(":").map(Number);
  const local = DateTime.fromJSDate(after, { zone });
  let candidate = local.startOf("day").set({ hour, minute });
  if (candidate.toMillis() <= after.getTime())
    candidate = local.plus({ days: 1 }).startOf("day").set({ hour, minute });
  // In a daylight-saving gap luxon moves the time forward, which is the right reading of "7:00".
  return candidate.toJSDate();
}

/** Whether [at] falls in quiet hours (10 PM to 7 AM) on the wall clock in [zone]. */
export function inQuietHours(zone: string, at: Date): boolean {
  const hour = DateTime.fromJSDate(at, { zone }).hour;
  return hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END;
}

const view = (row: NotificationSettings | null): NotificationSettingsView => ({
  timeZone: row?.timeZone ?? DEFAULT_ZONE,
  morningEnabled: row?.morningEnabled ?? false,
  morningTime: row?.morningTime ?? DEFAULT_MORNING_TIME,
  eveningEnabled: row?.eveningEnabled ?? false,
  eveningTime: row?.eveningTime ?? DEFAULT_EVENING_TIME,
  prayerEnabled: row?.prayerEnabled ?? true,
  reminderPrompted: Boolean(row?.reminderPromptedAt),
});

/**
 * Push notifications: the phones each account is signed in on, the account's choices, and the
 * per-minute job that sends reading reminders and "someone prayed for your request".
 */
export function createNotificationService({
  db,
  sender = () => disabledPushSender,
  now = () => new Date(),
}: Deps) {
  /** Next send times for [settings], from [at]. Off means no time at all. */
  function schedule(
    settings: Pick<
      NotificationSettingsView,
      | "timeZone"
      | "morningEnabled"
      | "morningTime"
      | "eveningEnabled"
      | "eveningTime"
    >,
    at: Date,
  ) {
    return {
      morningNextAt: settings.morningEnabled
        ? nextLocalTime(settings.morningTime, settings.timeZone, at)
        : null,
      eveningNextAt: settings.eveningEnabled
        ? nextLocalTime(settings.eveningTime, settings.timeZone, at)
        : null,
    };
  }

  /** Sends [message] to every phone of [userId], forgetting tokens FCM says are gone. */
  async function sendToUser(
    userId: string,
    build: (locale: ReturnType<typeof notificationLocale>) => PushMessage,
  ) {
    const push = sender();
    if (!push.enabled) return 0;
    const devices = await db().deviceToken.findMany({
      where: { userId },
      select: { token: true, locale: true },
    });
    let delivered = 0;
    for (const device of devices) {
      const result = await push.send(
        device.token,
        build(notificationLocale(device.locale)),
      );
      if (result === "sent") delivered++;
      if (result === "invalid_token")
        await db().deviceToken.deleteMany({ where: { token: device.token } });
    }
    return delivered;
  }

  async function lastChapter(userId: string): Promise<LastChapter> {
    const row = await db().chapterRead.findFirst({
      where: { userId },
      orderBy: { readAt: "desc" },
      select: { version: true, bookId: true, chapter: true },
    });
    return row ?? null;
  }

  /** One reminder slot: claims every due row (so an overlapping run can't send twice), then sends. */
  async function sendReminders(kind: "morning" | "evening", at: Date) {
    const morning = kind === "morning";
    const due = await db().notificationSettings.findMany({
      where: morning
        ? { morningEnabled: true, morningNextAt: { lte: at } }
        : { eveningEnabled: true, eveningNextAt: { lte: at } },
      orderBy: morning ? { morningNextAt: "asc" } : { eveningNextAt: "asc" },
      take: BATCH,
    });
    let sent = 0;
    for (const row of due) {
      const dueAt = (morning ? row.morningNextAt : row.eveningNextAt) as Date;
      const next = nextLocalTime(
        morning ? row.morningTime : row.eveningTime,
        row.timeZone,
        at,
      );
      // Moving the time on only if it is still the one read above is the claim: a second
      // process running the same minute finds it already moved and sends nothing.
      const claimed = await db().notificationSettings.updateMany({
        where: morning
          ? { userId: row.userId, morningNextAt: dueAt }
          : { userId: row.userId, eveningNextAt: dueAt },
        data: morning ? { morningNextAt: next } : { eveningNextAt: next },
      });
      if (claimed.count === 0) continue;
      if (at.getTime() - dueAt.getTime() > REMINDER_LATE_LIMIT_MS) continue;
      if (kind === "evening") {
        const startOfDay = DateTime.fromJSDate(at, { zone: row.timeZone })
          .startOf("day")
          .toJSDate();
        const readToday = await db().chapterRead.findFirst({
          where: { userId: row.userId, readAt: { gte: startOfDay } },
          select: { userId: true },
        });
        if (readToday) continue;
      }
      const last = await lastChapter(row.userId);
      sent += await sendToUser(row.userId, (locale) =>
        reminderMessage(kind, locale, last),
      );
    }
    return sent;
  }

  /**
   * Prayer notifications, per owner and request: the first at once, then at most one summary
   * every 30 minutes, nothing in the owner's quiet hours (they end in one summary at 7 AM), and
   * nothing at all when the owner turned prayer notifications off.
   */
  async function sendPrayerNotifications(at: Date) {
    const pending = await db().notificationOutbox.findMany({
      where: { status: "pending" },
      orderBy: { createdAt: "asc" },
      take: BATCH * 4,
    });
    const groups = new Map<string, typeof pending>();
    for (const row of pending) {
      const key = `${row.recipientId}:${row.requestId}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const settingsCache = new Map<string, NotificationSettingsView>();
    let sent = 0;
    for (const rows of groups.values()) {
      const { recipientId, requestId } = rows[0];
      if (!settingsCache.has(recipientId)) {
        settingsCache.set(
          recipientId,
          view(
            await db().notificationSettings.findUnique({
              where: { userId: recipientId },
            }),
          ),
        );
      }
      const settings = settingsCache.get(recipientId)!;
      const ids = rows.map((row) => row.id);
      const newest = rows[rows.length - 1];
      if (
        !settings.prayerEnabled ||
        at.getTime() - newest.createdAt.getTime() >
          PRAYER_NOTIFICATION_MAX_AGE_MS
      ) {
        await db().notificationOutbox.updateMany({
          where: { id: { in: ids }, status: "pending" },
          data: { status: "skipped", sentAt: at },
        });
        continue;
      }
      if (inQuietHours(settings.timeZone, at)) continue;
      const previous = await db().notificationOutbox.findFirst({
        where: { recipientId, requestId, status: "sent" },
        orderBy: { sentAt: "desc" },
        select: { sentAt: true },
      });
      if (
        previous?.sentAt &&
        at.getTime() - previous.sentAt.getTime() < PRAYER_SUMMARY_INTERVAL_MS
      )
        continue;
      const claimed = await db().notificationOutbox.updateMany({
        where: { id: { in: ids }, status: "pending" },
        data: { status: "sent", sentAt: at },
      });
      if (claimed.count === 0) continue;
      sent += await sendToUser(recipientId, (locale) =>
        prayerMessage(locale, {
          kind: newest.kind,
          requestId,
          circleId: newest.circleId,
          actorName: newest.actorName,
          count: claimed.count,
        }),
      );
    }
    return sent;
  }

  async function updateSettings(
    userId: string,
    change: NotificationSettingsChange,
  ): Promise<NotificationSettingsView> {
    if (change.timeZone !== undefined && !isValidTimeZone(change.timeZone)) {
      throw new NotificationError(
        400,
        "invalid_time_zone",
        "That time zone is not recognised.",
      );
    }
    const current = await db().notificationSettings.findUnique({
      where: { userId },
    });
    const merged = { ...view(current), ...change };
    const at = now();
    const timing = schedule(merged, at);
    const data = {
      timeZone: merged.timeZone,
      morningEnabled: merged.morningEnabled,
      morningTime: merged.morningTime,
      eveningEnabled: merged.eveningEnabled,
      eveningTime: merged.eveningTime,
      prayerEnabled: merged.prayerEnabled,
      // Keep a still-valid scheduled time when nothing about that reminder changed.
      morningNextAt:
        current?.morningNextAt &&
        current.morningEnabled &&
        merged.morningEnabled &&
        current.morningTime === merged.morningTime &&
        current.timeZone === merged.timeZone
          ? current.morningNextAt
          : timing.morningNextAt,
      eveningNextAt:
        current?.eveningNextAt &&
        current.eveningEnabled &&
        merged.eveningEnabled &&
        current.eveningTime === merged.eveningTime &&
        current.timeZone === merged.timeZone
          ? current.eveningNextAt
          : timing.eveningNextAt,
      ...(change.reminderPrompted
        ? { reminderPromptedAt: current?.reminderPromptedAt ?? at }
        : {}),
    };
    const row = await db().notificationSettings.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return view(row);
  }

  return {
    updateSettings,

    /** Registers this phone for the signed-in account (moving it from whoever had it before). */
    async registerDevice(
      userId: string,
      input: {
        token: string;
        platform: DevicePlatform;
        locale?: string;
        appVersion?: string;
        timeZone?: string;
      },
    ) {
      if (input.timeZone !== undefined && !isValidTimeZone(input.timeZone)) {
        throw new NotificationError(
          400,
          "invalid_time_zone",
          "That time zone is not recognised.",
        );
      }
      const at = now();
      const locale = notificationLocale(input.locale);
      await db().deviceToken.upsert({
        where: { token: input.token },
        create: {
          userId,
          token: input.token,
          platform: input.platform,
          locale,
          appVersion: input.appVersion ?? null,
          lastSeenAt: at,
        },
        update: {
          userId,
          platform: input.platform,
          locale,
          appVersion: input.appVersion ?? null,
          lastSeenAt: at,
        },
      });
      if (input.timeZone)
        await updateSettings(userId, { timeZone: input.timeZone });
      return { registered: true };
    },

    /** Forgets this phone for the signed-in account, e.g. on sign-out. */
    async removeDevice(userId: string, token: string) {
      await db().deviceToken.deleteMany({ where: { userId, token } });
      return { removed: true };
    },

    async settings(userId: string): Promise<NotificationSettingsView> {
      return view(
        await db().notificationSettings.findUnique({ where: { userId } }),
      );
    },

    /** Everything due now. Called every minute by src/server.ts. */
    async runDue() {
      // With push off, or on but unable to sign in to Firebase yet, leave everything as it is:
      // prayers stay pending and reminders stay scheduled, so once push works it sends what is
      // still fresh.
      const push = sender();
      if (!push.enabled || (push.ready && !(await push.ready())))
        return { morning: 0, evening: 0, prayers: 0 };
      const at = now();
      const morning = await sendReminders("morning", at);
      const evening = await sendReminders("evening", at);
      const prayers = await sendPrayerNotifications(at);
      return { morning, evening, prayers };
    },

    /** Forgets idle phones and old sent notifications. Called hourly. */
    async cleanUp() {
      const at = now().getTime();
      const devices = await db().deviceToken.deleteMany({
        where: { lastSeenAt: { lt: new Date(at - DEVICE_TOKEN_MAX_IDLE_MS) } },
      });
      const outbox = await db().notificationOutbox.deleteMany({
        where: {
          status: { not: "pending" },
          createdAt: { lt: new Date(at - SENT_NOTIFICATION_RETENTION_MS) },
        },
      });
      return { devices: devices.count, outbox: outbox.count };
    },
  };
}

export type NotificationService = ReturnType<typeof createNotificationService>;

let configuredSender: PushSender = disabledPushSender;

/** Set once at startup from the Firebase settings (see src/server.ts and push-sender.service.ts). */
export const usePushSender = (sender: PushSender) => {
  configuredSender = sender;
};

export default createNotificationService({
  db: getPrisma,
  sender: () => configuredSender,
});
