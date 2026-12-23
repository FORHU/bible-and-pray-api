import { expect } from "chai";
import { describe, it } from "mocha";
import { createHomeStatsService } from "../src/services/home-stats.service";
import { createUser, describeDb } from "./helpers/db";

/**
 * The three Home counters, against real tables.
 *
 * They exist because the mobile app had no honest source for them: a page of the wall is not a
 * total, and a per-round counter is not a count of prayers. Each one here is an aggregate over the
 * table that actually holds the records.
 *
 * The clock is injected, so the Manila day boundaries are exercised as fixed instants rather than
 * depending on when the suite happens to run.
 */
describeDb("Home stats service", ({ db }) => {
  // 09:00 on 23 December in Manila. That day runs [22nd 16:00Z, 23rd 16:00Z).
  const noonManila = new Date("2026-12-23T01:00:00.000Z");
  const service = (at: Date = noonManila) => createHomeStatsService({ db, now: () => at });

  let audioKeys = 0;

  /** A live recording. Each one takes a different user and book, as the unique indexes require. */
  async function voiceOver(
    userId: string,
    where: { version?: string; bookId: string; chapter?: number; verse?: number },
    removed = false,
  ) {
    return db().voiceOver.create({
      data: {
        userId,
        version: where.version ?? "en-asv",
        bookId: where.bookId,
        chapter: where.chapter ?? 1,
        verse: where.verse ?? 1,
        // A removed recording releases its slots: the CHECK constraint ties `live` to the status.
        status: removed ? "removed" : "active",
        live: removed ? null : true,
        removedAt: removed ? new Date("2026-12-20T00:00:00.000Z") : null,
        audioKey: `voice-${++audioKeys}-${Date.now()}`,
        mimeType: "audio/wav",
        sizeBytes: 1024,
        durationMs: 4000,
      },
    });
  }

  async function prayerRequest(ownerId: string, createdAt: Date, title = "Please pray") {
    return db().prayerRequest.create({
      data: { ownerId, title, category: "Family", createdAt },
    });
  }

  /** A round on [requestId], plus one voice prayer from each of [accountIds]. */
  async function prayersOn(requestId: string, accountIds: string[], number = 1) {
    const round = await db().prayerRound.create({
      data: {
        requestId,
        number,
        startedAt: new Date("2026-12-23T00:00:00.000Z"),
        expiresAt: new Date("2026-12-24T00:00:00.000Z"),
      },
    });
    for (const accountId of accountIds) {
      const participant = await db().prayerParticipant.create({ data: { requestId, accountId } });
      await db().prayerVoice.create({
        data: {
          roundId: round.id,
          participantId: participant.id,
          createdAt: new Date("2026-12-23T02:00:00.000Z"),
          audioExpiresAt: new Date("2026-12-24T02:00:00.000Z"),
          audioKey: `prayer-${++audioKeys}-${Date.now()}`,
          durationMs: 20000,
          mimeType: "audio/wav",
        },
      });
    }
    return round;
  }

  it("counts nothing on empty tables rather than failing", async () => {
    expect(await service().stats()).to.deep.equal({ voicesTotal: 0, requestsToday: 0, prayersTotal: 0 });
  });

  describe("voicesTotal", () => {
    it("counts live recordings across books and translations", async () => {
      const reader = await createUser(db());
      const other = await createUser(db());
      await voiceOver(reader.id, { bookId: "genesis", verse: 1 });
      await voiceOver(reader.id, { bookId: "exodus", verse: 1 });
      // Another translation of the same verse is its own recording.
      await voiceOver(other.id, { bookId: "genesis", verse: 1, version: "de-tkw" });

      expect((await service().stats()).voicesTotal).to.equal(3);
    });

    it("leaves out recordings that were removed", async () => {
      const reader = await createUser(db());
      const moderated = await createUser(db());
      await voiceOver(reader.id, { bookId: "genesis", verse: 1 });
      await voiceOver(moderated.id, { bookId: "psalms", verse: 2 }, true);

      expect((await service().stats()).voicesTotal).to.equal(1);
    });

    it("keeps counting a recording that is flagged or under review, since it still plays", async () => {
      const first = await createUser(db());
      const second = await createUser(db());
      const flagged = await voiceOver(first.id, { bookId: "genesis", verse: 3 });
      const reviewing = await voiceOver(second.id, { bookId: "exodus", verse: 4 });
      await db().voiceOver.update({ where: { id: flagged.id }, data: { status: "flagged" } });
      await db().voiceOver.update({ where: { id: reviewing.id }, data: { status: "under_review" } });

      expect((await service().stats()).voicesTotal).to.equal(2);
    });
  });

  describe("requestsToday", () => {
    it("counts requests opened during the Manila day", async () => {
      const owner = await createUser(db());
      await prayerRequest(owner.id, new Date("2026-12-22T16:00:00.000Z"), "at midnight Manila");
      await prayerRequest(owner.id, new Date("2026-12-23T01:00:00.000Z"), "mid-morning");
      await prayerRequest(owner.id, new Date("2026-12-23T15:59:59.999Z"), "just before midnight");

      expect((await service().stats()).requestsToday).to.equal(3);
    });

    it("leaves out one opened a second before the day began", async () => {
      const owner = await createUser(db());
      await prayerRequest(owner.id, new Date("2026-12-22T15:59:59.999Z"), "yesterday, 23:59:59 Manila");

      expect((await service().stats()).requestsToday).to.equal(0);
    });

    it("leaves out one opened after the day ended", async () => {
      const owner = await createUser(db());
      await prayerRequest(owner.id, new Date("2026-12-23T16:00:00.000Z"), "tomorrow, 00:00 Manila");

      expect((await service().stats()).requestsToday).to.equal(0);
    });

    // The reason a rolling 24-hour window is wrong: a request opened last night is still open now,
    // but it was not submitted today.
    it("leaves out yesterday evening's request even though its round is still open", async () => {
      const owner = await createUser(db());
      const yesterday = await prayerRequest(owner.id, new Date("2026-12-22T13:00:00.000Z"), "21:00 Manila yesterday");
      await db().prayerRound.create({
        data: {
          requestId: yesterday.id,
          number: 1,
          startedAt: new Date("2026-12-22T13:00:00.000Z"),
          // Still active at the moment the counters are read.
          expiresAt: new Date("2026-12-23T13:00:00.000Z"),
          status: "active",
        },
      });

      const stats = await service().stats();
      expect(stats.requestsToday).to.equal(0, "submitted yesterday, so not today's");
    });

    it("follows the Manila day, not the UTC one", async () => {
      const owner = await createUser(db());
      // 08:00 on 23 December in Manila is still 22 December in UTC.
      await prayerRequest(owner.id, new Date("2026-12-23T00:00:00.000Z"));

      expect((await service().stats()).requestsToday).to.equal(1);
      // Read from the following Manila day, the same row no longer counts.
      expect((await service(new Date("2026-12-24T01:00:00.000Z")).stats()).requestsToday).to.equal(0);
    });

    it("counts past a wall page, so paging cannot cap it", async () => {
      const owner = await createUser(db());
      // The wall serves 50 per page; the counter is an aggregate, not a page.
      await db().prayerRequest.createMany({
        data: Array.from({ length: 60 }, (_, i) => ({
          ownerId: owner.id,
          title: `Request ${i + 1}`,
          category: "Family",
          createdAt: new Date("2026-12-23T01:00:00.000Z"),
        })),
      });

      expect((await service().stats()).requestsToday).to.equal(60);
    });
  });

  describe("prayersTotal", () => {
    it("counts prayers, not requests, across several requests", async () => {
      const owner = await createUser(db());
      const first = await createUser(db());
      const second = await createUser(db());
      const requestA = await prayerRequest(owner.id, noonManila, "A");
      const requestB = await prayerRequest(owner.id, noonManila, "B");
      await prayersOn(requestA.id, [first.id, second.id]);
      await prayersOn(requestB.id, [first.id]);

      const stats = await service().stats();
      expect(stats.prayersTotal).to.equal(3);
      expect(stats.requestsToday).to.equal(2, "two requests carried three prayers between them");
    });

    it("counts a prayer whose audio has expired and been cleared", async () => {
      const owner = await createUser(db());
      const prayerGiver = await createUser(db());
      const request = await prayerRequest(owner.id, noonManila);
      await prayersOn(request.id, [prayerGiver.id]);
      // purgeExpiredAudio only clears the key; the prayer itself stays on the record.
      await db().prayerVoice.updateMany({ data: { audioKey: null } });

      expect((await service().stats()).prayersTotal).to.equal(1);
    });

    it("counts prayers from earlier days too, being a running total", async () => {
      const owner = await createUser(db());
      const prayerGiver = await createUser(db());
      const old = await prayerRequest(owner.id, new Date("2026-12-01T01:00:00.000Z"), "an old thread");
      await prayersOn(old.id, [prayerGiver.id]);

      const stats = await service().stats();
      expect(stats.prayersTotal).to.equal(1);
      expect(stats.requestsToday).to.equal(0, "the request itself is not today's");
    });

    it("counts each person once per round, as the unique index requires", async () => {
      const owner = await createUser(db());
      const prayerGiver = await createUser(db());
      const request = await prayerRequest(owner.id, noonManila);
      const round = await prayersOn(request.id, [prayerGiver.id]);

      const participant = await db().prayerParticipant.findFirstOrThrow({ where: { requestId: request.id } });
      let rejected = false;
      try {
        await db().prayerVoice.create({
          data: {
            roundId: round.id,
            participantId: participant.id,
            createdAt: new Date("2026-12-23T03:00:00.000Z"),
            audioExpiresAt: new Date("2026-12-24T03:00:00.000Z"),
            durationMs: 20000,
            mimeType: "audio/wav",
          },
        });
      } catch {
        rejected = true;
      }

      expect(rejected).to.equal(true, "a second prayer in the same round must not be storable");
      expect((await service().stats()).prayersTotal).to.equal(1);
    });
  });

  it("reads all three together, each from its own table", async () => {
    const reader = await createUser(db());
    const owner = await createUser(db());
    const prayerGiver = await createUser(db());
    await voiceOver(reader.id, { bookId: "genesis", verse: 1 });
    const today = await prayerRequest(owner.id, noonManila);
    await prayerRequest(owner.id, new Date("2026-12-20T01:00:00.000Z"), "older");
    await prayersOn(today.id, [prayerGiver.id]);

    expect(await service().stats()).to.deep.equal({ voicesTotal: 1, requestsToday: 1, prayersTotal: 1 });
  });
});
