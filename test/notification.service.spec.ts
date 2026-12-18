import { expect } from "chai";
import { beforeEach, describe, it } from "mocha";
import { PushMessage } from "../src/models/notification.model";
import { queuePrayerNotification } from "../src/repositories/notification.repository";
import { createCirclePrayerService } from "../src/services/circle-prayer.service";
import { createCircleService } from "../src/services/circle.service";
import { createNotificationService, inQuietHours, nextLocalTime } from "../src/services/notification.service";
import { createPrayerRequestService } from "../src/services/prayer-request.service";
import { PushResult, PushSender } from "../src/services/push-sender.service";
import { wav } from "./helpers/audio";
import { createUser, describeDb, tempStorage } from "./helpers/db";

describe("Notification times", () => {
  it("finds the next local reminder time in the user's zone", () => {
    // 2026-12-18 06:30 in Manila (UTC+8) is 2026-12-17 22:30 UTC.
    const at = new Date("2026-12-17T22:30:00.000Z");
    expect(nextLocalTime("07:00", "Asia/Manila", at).toISOString()).to.equal("2026-12-17T23:00:00.000Z");
    expect(nextLocalTime("20:00", "Asia/Manila", at).toISOString()).to.equal("2026-12-18T12:00:00.000Z");
    // Exactly on time counts as passed: the next one is tomorrow.
    expect(nextLocalTime("07:00", "Asia/Manila", new Date("2026-12-17T23:00:00.000Z")).toISOString()).to.equal(
      "2026-12-18T23:00:00.000Z",
    );
  });

  it("keeps the same local time across a daylight saving change", () => {
    // New York moves from UTC-5 to UTC-4 on 2027-03-14.
    const before = nextLocalTime("07:00", "America/New_York", new Date("2027-03-13T13:00:00.000Z"));
    const after = nextLocalTime("07:00", "America/New_York", before);
    expect(before.toISOString()).to.equal("2027-03-14T11:00:00.000Z");
    expect(after.toISOString()).to.equal("2027-03-15T11:00:00.000Z");
  });

  it("treats 10 PM to 7 AM local as quiet hours", () => {
    expect(inQuietHours("Asia/Manila", new Date("2026-12-18T14:00:00.000Z"))).to.equal(true); // 10 PM
    expect(inQuietHours("Asia/Manila", new Date("2026-12-18T22:59:00.000Z"))).to.equal(true); // 6:59 AM
    expect(inQuietHours("Asia/Manila", new Date("2026-12-18T23:00:00.000Z"))).to.equal(false); // 7 AM
    expect(inQuietHours("Asia/Manila", new Date("2026-12-18T13:59:00.000Z"))).to.equal(false); // 9:59 PM
  });
});

type Sent = { token: string; message: PushMessage };

function fakeSender(results: Record<string, PushResult> = {}) {
  const sent: Sent[] = [];
  const sender: PushSender = {
    enabled: true,
    async send(token, message) {
      sent.push({ token, message });
      return results[token] ?? "sent";
    },
  };
  return { sender, sent };
}

describeDb("Notification service", ({ db }) => {
  let clock = new Date("2026-12-18T04:00:00.000Z"); // noon in Manila
  let push = fakeSender();
  const service = () => createNotificationService({ db, sender: () => push.sender, now: () => clock });
  const minutes = (n: number) => (clock = new Date(clock.getTime() + n * 60_000));

  beforeEach(() => {
    clock = new Date("2026-12-18T04:00:00.000Z");
    push = fakeSender();
  });

  async function phone(userId: string, token: string, locale = "en", timeZone = "Asia/Manila") {
    await service().registerDevice(userId, { token, platform: "android", locale, timeZone });
  }

  describe("devices", () => {
    it("registers a phone, and moves it when another account signs in on it", async () => {
      const ana = await createUser(db(), "Ana");
      const ben = await createUser(db(), "Ben");

      await phone(ana.id, "token-1", "es-MX");
      expect(await db().deviceToken.findMany({ select: { userId: true, token: true, locale: true } })).to.deep.equal([
        { userId: ana.id, token: "token-1", locale: "es" },
      ]);

      await phone(ben.id, "token-1");
      expect(await db().deviceToken.findMany({ select: { userId: true, locale: true } })).to.deep.equal([{ userId: ben.id, locale: "en" }]);
    });

    it("forgets a phone on sign-out, but only for its own account", async () => {
      const ana = await createUser(db());
      const ben = await createUser(db());
      await phone(ana.id, "token-1");

      await service().removeDevice(ben.id, "token-1");
      expect(await db().deviceToken.count()).to.equal(1);
      await service().removeDevice(ana.id, "token-1");
      expect(await db().deviceToken.count()).to.equal(0);
    });

    it("saves the phone's time zone and refuses one that does not exist", async () => {
      const ana = await createUser(db());
      await phone(ana.id, "token-1", "en", "Asia/Tokyo");
      expect((await service().settings(ana.id)).timeZone).to.equal("Asia/Tokyo");

      let caught: unknown;
      try {
        await phone(ana.id, "token-1", "en", "Mars/Olympus");
      } catch (error) {
        caught = error;
      }
      expect(caught).to.include({ status: 400, code: "invalid_time_zone" });
    });

    it("forgets phones idle for 60 days", async () => {
      const ana = await createUser(db());
      await phone(ana.id, "old");
      clock = new Date(clock.getTime() + 61 * 24 * 3600_000);
      await phone(ana.id, "new");

      expect(await service().cleanUp()).to.deep.equal({ devices: 1, outbox: 0 });
      expect((await db().deviceToken.findMany()).map((row) => row.token)).to.deep.equal(["new"]);
    });
  });

  describe("settings", () => {
    it("starts with reminders off at 7 AM and 8 PM, and prayer notifications on", async () => {
      const ana = await createUser(db());
      expect(await service().settings(ana.id)).to.deep.equal({
        timeZone: "UTC",
        morningEnabled: false,
        morningTime: "07:00",
        eveningEnabled: false,
        eveningTime: "20:00",
        prayerEnabled: true,
        reminderPrompted: false,
      });
    });

    it("schedules a reminder when it is turned on and clears it when turned off", async () => {
      const ana = await createUser(db());
      await phone(ana.id, "token-1");

      await service().updateSettings(ana.id, { morningEnabled: true, eveningEnabled: true, eveningTime: "21:30" });
      let row = await db().notificationSettings.findUniqueOrThrow({ where: { userId: ana.id } });
      expect(row.morningNextAt?.toISOString()).to.equal("2026-12-18T23:00:00.000Z");
      expect(row.eveningNextAt?.toISOString()).to.equal("2026-12-18T13:30:00.000Z");

      await service().updateSettings(ana.id, { morningEnabled: false });
      row = await db().notificationSettings.findUniqueOrThrow({ where: { userId: ana.id } });
      expect(row.morningNextAt).to.equal(null);
      expect(row.eveningNextAt?.toISOString()).to.equal("2026-12-18T13:30:00.000Z");
    });

    it("moves reminders to the new local time when the time zone changes", async () => {
      const ana = await createUser(db());
      await phone(ana.id, "token-1");
      await service().updateSettings(ana.id, { morningEnabled: true });

      await phone(ana.id, "token-1", "en", "Asia/Tokyo");
      const row = await db().notificationSettings.findUniqueOrThrow({ where: { userId: ana.id } });
      expect(row.morningNextAt?.toISOString()).to.equal("2026-12-18T22:00:00.000Z");
    });

    it("remembers that the one-time reminder prompt was shown", async () => {
      const ana = await createUser(db());
      expect((await service().updateSettings(ana.id, { reminderPrompted: true })).reminderPrompted).to.equal(true);
      expect((await service().settings(ana.id)).reminderPrompted).to.equal(true);
    });
  });

  describe("reading reminders", () => {
    async function readChapter(userId: string, readAt: Date) {
      await db().chapterRead.create({ data: { userId, version: "en-asv", bookId: "john", chapter: 3, readAt } });
    }

    it("sends the morning reminder at the local time, once, then schedules tomorrow's", async () => {
      const ana = await createUser(db());
      await phone(ana.id, "token-1");
      await service().updateSettings(ana.id, { morningEnabled: true });

      clock = new Date("2026-12-18T22:59:00.000Z");
      await service().runDue();
      expect(push.sent).to.have.length(0);

      clock = new Date("2026-12-18T23:00:30.000Z");
      await Promise.all([service().runDue(), service().runDue()]);
      expect(push.sent).to.have.length(1);
      expect(push.sent[0].message).to.deep.include({ title: "Morning reading", channelId: "reading_reminders" });
      expect(push.sent[0].message.data).to.deep.equal({ type: "reading", reminder: "morning" });

      const row = await db().notificationSettings.findUniqueOrThrow({ where: { userId: ana.id } });
      expect(row.morningNextAt?.toISOString()).to.equal("2026-12-19T23:00:00.000Z");
    });

    it("opens the chapter read last, and writes in the phone's language", async () => {
      const ana = await createUser(db());
      await phone(ana.id, "token-1", "tl");
      await readChapter(ana.id, new Date("2026-12-10T00:00:00.000Z"));
      await service().updateSettings(ana.id, { morningEnabled: true });

      clock = new Date("2026-12-18T23:00:00.000Z");
      await service().runDue();
      expect(push.sent[0].message.title).to.equal("Pagbasa sa umaga");
      expect(push.sent[0].message.data).to.deep.equal({ type: "reading", reminder: "morning", version: "en-asv", book: "john", chapter: "3" });
    });

    it("skips the evening reminder when a chapter was read that day", async () => {
      const ana = await createUser(db());
      const ben = await createUser(db());
      await phone(ana.id, "ana");
      await phone(ben.id, "ben");
      await service().updateSettings(ana.id, { eveningEnabled: true });
      await service().updateSettings(ben.id, { eveningEnabled: true });
      // Ana read this morning (Manila); Ben read yesterday.
      await readChapter(ana.id, new Date("2026-12-18T01:00:00.000Z"));
      await readChapter(ben.id, new Date("2026-12-17T10:00:00.000Z"));

      clock = new Date("2026-12-18T12:00:00.000Z");
      await service().runDue();
      expect(push.sent.map((s) => s.token)).to.deep.equal(["ben"]);
      const row = await db().notificationSettings.findUniqueOrThrow({ where: { userId: ana.id } });
      expect(row.eveningNextAt?.toISOString()).to.equal("2026-12-19T12:00:00.000Z");
    });

    it("skips a reminder more than 30 minutes late instead of sending it", async () => {
      const ana = await createUser(db());
      await phone(ana.id, "token-1");
      await service().updateSettings(ana.id, { morningEnabled: true });

      clock = new Date("2026-12-18T23:45:00.000Z");
      await service().runDue();
      expect(push.sent).to.have.length(0);
      const row = await db().notificationSettings.findUniqueOrThrow({ where: { userId: ana.id } });
      expect(row.morningNextAt?.toISOString()).to.equal("2026-12-19T23:00:00.000Z");
    });

    it("forgets a phone that FCM says is gone", async () => {
      const ana = await createUser(db());
      await phone(ana.id, "gone");
      await phone(ana.id, "live");
      await service().updateSettings(ana.id, { morningEnabled: true });
      push = fakeSender({ gone: "invalid_token" });

      clock = new Date("2026-12-18T23:00:00.000Z");
      await service().runDue();
      expect((await db().deviceToken.findMany()).map((row) => row.token)).to.deep.equal(["live"]);
    });
  });

  describe("prayer notifications", () => {
    const prayers = () => createPrayerRequestService({ db, now: () => clock, storage: tempStorage().storage });
    const circles = () => createCircleService({ db });
    const board = () => createCirclePrayerService({ db });

    async function wallRequest(ownerId: string) {
      return prayers().create({ ownerId, title: "Healing for my mother", category: "Health", text: "Private details", anonymous: false });
    }

    async function pray(requestId: string, roundId: string, name: string) {
      const partner = await createUser(db(), name);
      await prayers().reply(requestId, roundId, partner.id, wav(1000));
    }

    it("tells the owner at once who prayed, never the request's title or text", async () => {
      const owner = await createUser(db(), "Owner");
      await phone(owner.id, "owner-phone");
      const request = await wallRequest(owner.id);

      await pray(request.id, request.roundId!, "Ana");
      await service().runDue();

      expect(push.sent).to.have.length(1);
      const { message } = push.sent[0];
      expect(message).to.deep.include({ title: "Ana prayed for your request", channelId: "prayer_updates", tag: `prayer-${request.id}` });
      expect(message.data).to.deep.equal({ type: "prayer", requestId: request.id });
      expect(JSON.stringify(message)).to.not.match(/Healing|Private details/);
    });

    it("sends one summary for later prayers, at most every 30 minutes", async () => {
      const owner = await createUser(db(), "Owner");
      await phone(owner.id, "owner-phone");
      const request = await wallRequest(owner.id);

      await pray(request.id, request.roundId!, "Ana");
      await service().runDue();
      for (const name of ["Ben", "Cara", "Dan"]) {
        minutes(5);
        await pray(request.id, request.roundId!, name);
        await service().runDue();
      }
      expect(push.sent).to.have.length(1);

      minutes(16);
      await service().runDue();
      expect(push.sent).to.have.length(2);
      expect(push.sent[1].message).to.deep.include({
        title: "3 people prayed for your request",
        body: "Dan and 2 others prayed for you.",
      });
    });

    it("holds prayers during quiet hours and sends one summary at 7 AM", async () => {
      const owner = await createUser(db(), "Owner");
      await phone(owner.id, "owner-phone");
      clock = new Date("2026-12-18T15:00:00.000Z"); // 11 PM in Manila
      const request = await wallRequest(owner.id);
      await pray(request.id, request.roundId!, "Ana");
      minutes(60);
      await pray(request.id, request.roundId!, "Ben");
      await service().runDue();
      expect(push.sent).to.have.length(0);

      clock = new Date("2026-12-18T23:00:00.000Z"); // 7 AM
      await service().runDue();
      expect(push.sent).to.have.length(1);
      expect(push.sent[0].message.title).to.equal("2 people prayed for your request");
    });

    it("sends nothing when the owner turned prayer notifications off", async () => {
      const owner = await createUser(db(), "Owner");
      await phone(owner.id, "owner-phone");
      await service().updateSettings(owner.id, { prayerEnabled: false });
      const request = await wallRequest(owner.id);

      await pray(request.id, request.roundId!, "Ana");
      await service().runDue();
      expect(push.sent).to.have.length(0);
      expect((await db().notificationOutbox.findFirstOrThrow()).status).to.equal("skipped");
    });

    it("tells a Circle request's author who prayed, with the Circle to open", async () => {
      const author = await createUser(db(), "Author");
      const member = await createUser(db(), "Ana");
      await phone(author.id, "author-phone", "es");
      const circle = await circles().create({ ownerId: author.id, name: "Study", visibility: "public", language: "English", country: "Philippines" });
      await circles().joinPublic(circle.id, member.id);
      const request = await board().create({ circleId: circle.id, userId: author.id, title: "Exams" });

      await board().prayFor({ circleId: circle.id, userId: member.id, requestId: request.id });
      await board().prayFor({ circleId: circle.id, userId: member.id, requestId: request.id });
      await service().runDue();

      expect(push.sent).to.have.length(1);
      expect(push.sent[0].message.title).to.equal("Ana oró por tu petición");
      expect(push.sent[0].message.data).to.deep.equal({ type: "circle_prayer", requestId: request.id, circleId: circle.id });
    });

    it("says Someone when the person who prayed has no name", async () => {
      const owner = await createUser(db(), "Owner");
      await phone(owner.id, "owner-phone");
      const request = await wallRequest(owner.id);
      const partner = await createUser(db(), null);
      await prayers().reply(request.id, request.roundId!, partner.id, wav(1000));

      await service().runDue();
      expect(push.sent[0].message.title).to.equal("Someone prayed for your request");
    });

    it("keeps prayers waiting while push is off, and sends them once it is on", async () => {
      const owner = await createUser(db(), "Owner");
      await phone(owner.id, "owner-phone");
      const request = await wallRequest(owner.id);
      const live = push;
      push = { sender: { enabled: false, send: async () => "failed" }, sent: [] };

      await pray(request.id, request.roundId!, "Ana");
      await service().runDue();
      expect(await db().notificationOutbox.count({ where: { status: "pending" } })).to.equal(1);

      push = live;
      minutes(10);
      await service().runDue();
      expect(push.sent.map((s) => s.message.title)).to.deep.equal(["Ana prayed for your request"]);
    });

    it("keeps prayers waiting while Firebase sign-in fails, and sends them once it works", async () => {
      const owner = await createUser(db(), "Owner");
      await phone(owner.id, "owner-phone");
      const request = await wallRequest(owner.id);
      const live = push;
      push = { sender: { enabled: true, ready: async () => false, send: async () => "failed" }, sent: [] };

      await pray(request.id, request.roundId!, "Ana");
      await service().runDue();
      expect(await db().notificationOutbox.count({ where: { status: "pending" } })).to.equal(1);

      push = live;
      minutes(10);
      await service().runDue();
      expect(push.sent.map((s) => s.message.title)).to.deep.equal(["Ana prayed for your request"]);
    });

    it("does not notify someone about their own prayer", async () => {
      const owner = await createUser(db(), "Owner");
      expect(await db().notificationOutbox.count()).to.equal(0);
      await queuePrayerNotification(db(), { kind: "prayer_wall", recipientId: owner.id, actorId: owner.id, requestId: owner.id });
      expect(await db().notificationOutbox.count()).to.equal(0);
    });
  });
});
