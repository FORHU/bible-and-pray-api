import { expect } from "chai";
import express from "express";
import jwt from "jsonwebtoken";
import { describe, it } from "mocha";
import request from "supertest";
import "../src/config";
import { createAuth } from "../src/middleware/auth.middleware";
import { jsonBody } from "../src/middleware/body.middleware";
import { ChapterRef, publicTranslation, translations, Verse } from "../src/models/bible.model";
import { StoreError, StoreErrors } from "../src/models/store.model";
import { RECORDING_AGREEMENT } from "../src/models/recording-agreement";
import { offlineVoicesEnabled, offlineVoicesRights, offlineVoicesWithoutAgreement } from "../src/models/translations/offline-voices-rights";
import { VoiceOverError } from "../src/models/voice-over.model";
import { validateEnvironment } from "../src/utils/environment";
import { createStoreRouter, manifestLimiter } from "../src/routes/store.route";
import { createVoiceOverRouter } from "../src/routes/voice-over.route";
import { createOfflineVoiceService, OfflineVoiceService } from "../src/services/offline-voice.service";
import type { StoreService } from "../src/services/store.service";
import { createVoiceOverService, VoiceOverService } from "../src/services/voice-over.service";
import { inspectAudio } from "../src/utils/audio.util";
import { ffmpegTranscoder, sha256, Transcoder } from "../src/utils/transcode.util";
import { mp4, wav } from "./helpers/audio";
import { createUser, describeDb, tempStorage } from "./helpers/db";

process.env.ACCESS_TOKEN_SECRET ||= "test-access-secret";

const readChapter = async (_: ChapterRef): Promise<Verse[]> =>
  Array.from({ length: 10 }, (_, i) => ({ verse: i + 1, text: `Verse ${i + 1}` }));

/** Stands in for ffmpeg: a small M4A whose bytes depend on the input, so checksums differ. */
const fakeTranscoder = (): Transcoder => async audio => Buffer.concat([mp4(1000), audio.subarray(0, 16)]);

const failingTranscoder: Transcoder = async () => {
  throw new Error("ffmpeg missing");
};

async function rejection(promise: Promise<unknown>): Promise<StoreError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof StoreError) return error;
    throw error;
  }
  throw new Error("expected a StoreError");
}

describe("Offline voices rights switch", () => {
  /** The translations the copyright list of 2026-12-18 cleared; Korean waits for a lawyer. */
  const cleared = ["en-asv", "arb-kehm", "ny-tccl", "cs-bkr", "ee-oal", "de-tkw", "sr-Latn-srp1865", "es-bes"];

  it("has a switch for every translation the app serves: on for the cleared ones, off for Korean", () => {
    for (const translation of translations) {
      expect(offlineVoicesRights, translation.id).to.have.property(translation.id);
      const on = cleared.includes(translation.id);
      expect(offlineVoicesRights[translation.id].enabled, translation.id).to.equal(on);
      expect(offlineVoicesEnabled(translation.id, {}), translation.id).to.equal(on);
    }
    expect(offlineVoicesEnabled("kor-korean", {})).to.equal(false);
  });

  it("records who approved each switch that is on, and when", () => {
    for (const rights of Object.values(offlineVoicesRights)) {
      if (rights.enabled) {
        expect(rights.approvedBy).to.match(/\S{3,}/);
        expect(rights.approvedOn).to.match(/^\d{4}-\d{2}-\d{2}$/);
        expect(rights.countries).to.not.be.empty;
      }
    }
  });

  it("says why each switch is still off", () => {
    for (const rights of Object.values(offlineVoicesRights)) {
      if (!rights.enabled) expect(rights.pending).to.match(/\S{3,}/);
    }
  });

  it("turns listed translations on for testing, outside production only", () => {
    const testing = { NODE_ENV: "development", OFFLINE_VOICES_TEST_TRANSLATIONS: " kor-korean , xx-other," };
    expect(offlineVoicesEnabled("kor-korean", testing)).to.equal(true);
    expect(offlineVoicesEnabled("kor-korean", { NODE_ENV: "development" })).to.equal(false);

    for (const NODE_ENV of ["production", " Production "]) {
      expect(offlineVoicesEnabled("kor-korean", { ...testing, NODE_ENV }), NODE_ENV).to.equal(false);
    }
  });

  it("honours the test setting on the dev server, whose deploy marks it, even with NODE_ENV=production", () => {
    // Korean is the translation whose rights switch is still off, so only the test setting turns it on.
    const devServer = { NODE_ENV: "production", FORHU_DEV_SERVER: "true", OFFLINE_VOICES_TEST_TRANSLATIONS: "kor-korean" };
    expect(offlineVoicesEnabled("kor-korean", devServer)).to.equal(true);
    expect(offlineVoicesEnabled("kor-korean", { ...devServer, OFFLINE_VOICES_TEST_TRANSLATIONS: "en-asv" })).to.equal(false);

    for (const FORHU_DEV_SERVER of [undefined, "", "false", "1", "yes"]) {
      expect(offlineVoicesEnabled("kor-korean", { ...devServer, FORHU_DEV_SERVER }), String(FORHU_DEV_SERVER)).to.equal(false);
    }
  });

  it("turns every known translation on with *, but never an unknown one", () => {
    const all = { NODE_ENV: "production", FORHU_DEV_SERVER: "true", OFFLINE_VOICES_TEST_TRANSLATIONS: "*" };
    for (const id of Object.keys(offlineVoicesRights)) expect(offlineVoicesEnabled(id, all), id).to.equal(true);
    expect(offlineVoicesEnabled("xx-unknown", all)).to.equal(false);
    expect(offlineVoicesEnabled("kor-korean", { ...all, FORHU_DEV_SERVER: undefined })).to.equal(false);
  });

  it("warns at startup while the test setting is on, and when production ignores it", () => {
    const on = validateEnvironment({ NODE_ENV: "development", OFFLINE_VOICES_TEST_TRANSLATIONS: "en-asv" }).warnings;
    expect(on.some(w => w.includes("Offline voices are on for testing in en-asv"))).to.equal(true);

    const ignored = validateEnvironment({ NODE_ENV: "production", OFFLINE_VOICES_TEST_TRANSLATIONS: "en-asv" }).warnings;
    expect(ignored.some(w => w.includes("ignored in production"))).to.equal(true);

    const devServer = validateEnvironment({ NODE_ENV: "production", FORHU_DEV_SERVER: "true", OFFLINE_VOICES_TEST_TRANSLATIONS: "*" }).warnings;
    expect(devServer.some(w => w.includes("every translation") && w.includes("On the dev server only"))).to.equal(true);
  });

  it("leaves the agreement out of offline voices only in development or on the dev server", () => {
    const on = { OFFLINE_VOICES_TEST_WITHOUT_AGREEMENT: "true" };
    expect(offlineVoicesWithoutAgreement({ NODE_ENV: "development", ...on })).to.equal(true);
    expect(offlineVoicesWithoutAgreement({ NODE_ENV: "production", FORHU_DEV_SERVER: "true", ...on })).to.equal(true);
    expect(offlineVoicesWithoutAgreement({ NODE_ENV: "production", ...on })).to.equal(false);
    expect(offlineVoicesWithoutAgreement({ NODE_ENV: "production", FORHU_DEV_SERVER: "true", OFFLINE_VOICES_TEST_WITHOUT_AGREEMENT: "false" })).to.equal(false);
    expect(offlineVoicesWithoutAgreement({ NODE_ENV: "development" })).to.equal(false);

    const devServer = validateEnvironment({ NODE_ENV: "production", FORHU_DEV_SERVER: "true", ...on }).warnings;
    expect(devServer.some(w => w.includes("not accepted the recording agreement") && w.includes("On the dev server only"))).to.equal(true);
    const ignored = validateEnvironment({ NODE_ENV: "production", ...on }).warnings;
    expect(ignored.some(w => w.includes("OFFLINE_VOICES_TEST_WITHOUT_AGREEMENT is ignored in production"))).to.equal(true);
  });

  it("treats an unknown translation as off", () => {
    expect(offlineVoicesEnabled("xx-unknown", {})).to.equal(false);
  });

  it("tells clients whether a translation offers offline voices", () => {
    for (const translation of translations) {
      // Korean waits on a lawyer's review; our own seeded translations wait on their release licence.
      const pending = translation.id === "kor-korean" || translation.source === "seeded";
      expect(publicTranslation(translation), translation.id).to.include({ offlineVoices: !pending });
    }
  });
});

describe("ffmpeg transcoder", function () {
  this.timeout(30000);

  it("turns a WAV recording into a smaller M4A of the same length", async () => {
    const original = wav(3000);
    const copy = await ffmpegTranscoder()(original, "wav");
    const info = inspectAudio(copy);
    expect(info.format).to.equal("m4a");
    expect(info.durationMs).to.be.within(2900, 3200);
    expect(copy.length).to.be.lessThan(original.length / 4);
  });

  it("fails with ffmpeg's message on a file that is not audio", async () => {
    try {
      await ffmpegTranscoder()(Buffer.from("not audio at all"), "wav");
    } catch (error) {
      expect((error as Error).message).to.match(/^ffmpeg failed/);
      return;
    }
    throw new Error("expected the transcoder to fail");
  });

  it("refuses an input extension that is not a plain word", async () => {
    try {
      await ffmpegTranscoder()(wav(1000), "../x");
    } catch (error) {
      expect((error as Error).message).to.equal("Invalid input extension.");
      return;
    }
    throw new Error("expected the transcoder to refuse");
  });
});

describeDb("Offline voices", ({ db }) => {
  const genesis = (verse: number, chapter = 1) => ({ version: "en-asv", book: "genesis", chapter, verse });
  const enabled = (version: string) => version === "en-asv";
  /** [userId] accepts the current recording agreement. */
  const agree = (userId: string) => db().recordingAgreement.create({ data: { userId, version: RECORDING_AGREEMENT.version } });

  const setup = ({ transcode = fakeTranscoder() as Transcoder | null, rightsOn = enabled, requireAgreement = true } = {}) => {
    const original = tempStorage();
    const offline = tempStorage();
    const voiceOvers = createVoiceOverService({
      db,
      storage: original.storage,
      offlineStorage: offline.storage,
      readChapter,
      transcode,
      offlineVoicesEnabled: rightsOn,
      requireAgreement,
    });
    const voices = createOfflineVoiceService({ db, offlineVoicesEnabled: rightsOn, requireAgreement });
    return { voiceOvers, voices, originalFiles: original.files, offlineFiles: offline.files };
  };

  describe("offline copies", () => {
    it("makes a compressed copy with checksums when a recording is submitted", async () => {
      const { voiceOvers, offlineFiles } = setup();
      const user = await createUser(db());
      const audio = wav(3000);

      const created = await voiceOvers.submit({ userId: user.id, ...genesis(1), audio });

      const row = await db().voiceOver.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.sha256).to.equal(sha256(audio));
      expect(row.offlineKey).to.be.a("string");
      expect(row.offlineMimeType).to.equal("audio/mp4");
      expect(row.offlineSizeBytes).to.be.greaterThan(0);
      expect(row.offlineSha256).to.match(/^[0-9a-f]{64}$/);
      expect(offlineFiles()).to.have.length(1);
    });

    it("still publishes the recording when the copy fails, and counts the failure", async () => {
      const { voiceOvers, offlineFiles } = setup({ transcode: failingTranscoder });
      const user = await createUser(db());

      const created = await voiceOvers.submit({ userId: user.id, ...genesis(1), audio: wav(2000) });

      expect(created.status).to.equal("active");
      const row = await db().voiceOver.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.offlineKey).to.equal(null);
      expect(row.offlineAttempts).to.equal(1);
      expect(row.sha256).to.match(/^[0-9a-f]{64}$/);
      expect(offlineFiles()).to.have.length(0);
    });

    it("retries missing copies from the stored original and stops after five failures", async () => {
      const original = tempStorage();
      const offline = tempStorage();
      const make = (transcode: Transcoder) =>
        createVoiceOverService({ db, storage: original.storage, offlineStorage: offline.storage, readChapter, transcode });
      const user = await createUser(db());
      const other = await createUser(db());
      const broken = await make(failingTranscoder).submit({ userId: user.id, ...genesis(1), audio: wav(2000) });
      // A recording made before offline copies existed: no copy, no checksum.
      const old = await createVoiceOverService({ db, storage: original.storage, readChapter }).submit({ userId: other.id, ...genesis(2), audio: wav(2500) });
      await db().voiceOver.update({ where: { id: old.id }, data: { sha256: null } });

      const transcode = fakeTranscoder();
      const result = await make(transcode).makeMissingOfflineCopies();

      expect(result).to.deep.equal({ attempted: 2, made: 2 });
      const rows = await db().voiceOver.findMany({ where: { id: { in: [broken.id, old.id] } } });
      for (const row of rows) {
        expect(row.offlineKey, row.id).to.be.a("string");
        expect(row.sha256, row.id).to.match(/^[0-9a-f]{64}$/);
      }
      expect(offline.files()).to.have.length(2);
      expect(await make(transcode).makeMissingOfflineCopies()).to.deep.equal({ attempted: 0, made: 0 });

      // Five failures and the job leaves it alone.
      const third = await createUser(db());
      const stuck = await make(failingTranscoder).submit({ userId: third.id, ...genesis(3), audio: wav(2000) });
      for (let i = 0; i < 4; i++) await make(failingTranscoder).makeMissingOfflineCopies();
      expect((await db().voiceOver.findUniqueOrThrow({ where: { id: stuck.id } })).offlineAttempts).to.equal(5);
      expect(await make(transcode).makeMissingOfflineCopies()).to.deep.equal({ attempted: 0, made: 0 });
    });

    it("makes no copies without a transcoder", async () => {
      const { voiceOvers, offlineFiles } = setup({ transcode: null });
      const user = await createUser(db());
      await voiceOvers.submit({ userId: user.id, ...genesis(1), audio: wav(2000) });
      expect(offlineFiles()).to.have.length(0);
      expect(await voiceOvers.makeMissingOfflineCopies()).to.deep.equal({ attempted: 0, made: 0 });
    });

    it("skips removed recordings", async () => {
      const { voiceOvers } = setup({ transcode: failingTranscoder });
      const user = await createUser(db());
      const created = await voiceOvers.submit({ userId: user.id, ...genesis(1), audio: wav(2000) });
      await db().voiceOver.update({ where: { id: created.id }, data: { status: "removed", live: null } });
      const { voiceOvers: retry } = setup();
      expect(await retry.makeMissingOfflineCopies()).to.deep.equal({ attempted: 0, made: 0 });
    });
  });

  describe("offline audio variant", () => {
    it("serves the compressed copy only for recordings that go into offline packs", async () => {
      const { voiceOvers } = setup();
      const ruth = await createUser(db());
      await agree(ruth.id);
      const created = await voiceOvers.submit({ userId: ruth.id, ...genesis(1), audio: wav(2000) });
      const row = await db().voiceOver.findUniqueOrThrow({ where: { id: created.id } });

      const file = await voiceOvers.audio(created.id, "offline");
      expect(file).to.include({ mimeType: "audio/mp4", size: row.offlineSizeBytes });
      expect((file as { path: string }).path).to.include(row.offlineKey!);
      expect(await voiceOvers.audio(created.id)).to.include({ mimeType: "audio/wav", size: row.sizeBytes });

      await db().voiceOver.update({ where: { id: created.id }, data: { status: "flagged" } });
      expect(await voiceOvers.audio(created.id, "offline")).to.equal(null);
      expect(await voiceOvers.audio(created.id)).to.not.equal(null);

      await db().voiceOver.update({ where: { id: created.id }, data: { status: "approved" } });
      expect(await voiceOvers.audio(created.id, "offline")).to.not.equal(null);

      const switchedOff = setup({ rightsOn: () => false });
      expect(await switchedOff.voiceOvers.audio(created.id, "offline")).to.equal(null);
    });

    it("has no offline copy until one is made", async () => {
      const { voiceOvers } = setup({ transcode: failingTranscoder });
      const user = await createUser(db());
      const created = await voiceOvers.submit({ userId: user.id, ...genesis(1), audio: wav(2000) });
      expect(await voiceOvers.audio(created.id, "offline")).to.equal(null);
    });
  });

  describe("manifest", () => {
    it("lists a book's ready recordings in reading order, for any signed-in reader", async () => {
      const { voiceOvers, voices } = setup();
      const [a, b, c] = [await createUser(db(), "Ana"), await createUser(db(), null), await createUser(db())];
      for (const u of [a, b, c]) await agree(u.id);
      const late = await voiceOvers.submit({ userId: a.id, ...genesis(3, 2), audio: wav(2000) });
      const early = await voiceOvers.submit({ userId: b.id, ...genesis(5, 1), audio: wav(4000) });
      await voiceOvers.submit({ userId: c.id, version: "en-asv", book: "exodus", chapter: 1, verse: 1, audio: wav(2000) });

      const manifest = await voices.manifest("genesis", "en-asv");

      expect(manifest).to.include({ format: "biblenprayer.voices.v1", pending: 0 });
      expect(manifest.book).to.deep.equal({ id: "genesis", name: "Genesis", chapters: 50 });
      expect(manifest.translation).to.include({ id: "en-asv", abbreviation: "ASV" });
      expect(manifest.items.map(i => i.id)).to.deep.equal([early.id, late.id]);
      const row = await db().voiceOver.findUniqueOrThrow({ where: { id: early.id } });
      expect(manifest.items[0]).to.deep.equal({
        id: early.id,
        chapter: 1,
        verse: 5,
        durationMs: 4000,
        sizeBytes: row.offlineSizeBytes,
        sha256: row.offlineSha256,
        mimeType: "audio/mp4",
        contributorName: "A reader",
        audioUrl: `/v1/voice-overs/${early.id}/audio?variant=offline`,
      });
      expect(manifest.items[1].contributorName).to.equal("Ana");
      expect(manifest.totalBytes).to.equal(manifest.items.reduce((s, i) => s + i.sizeBytes, 0));
      expect(manifest.revision).to.match(/^[0-9a-f]{32}$/);
      expect(JSON.stringify(manifest)).to.not.include("@example.com");
    });

    it("leaves out flagged, under-review and removed recordings, and counts ones still without a copy", async () => {
      const { voiceOvers, voices } = setup();
      const failing = setup({ transcode: failingTranscoder });
      const users = await Promise.all([1, 2, 3, 4, 5].map(() => createUser(db())));
      for (const u of users) await agree(u.id);
      const [active, flagged, review, removed] = await Promise.all(
        users.slice(0, 4).map((u, i) => voiceOvers.submit({ userId: u.id, ...genesis(i + 1), audio: wav(2000) })),
      );
      await failing.voiceOvers.submit({ userId: users[4].id, ...genesis(9), audio: wav(2000) });
      await db().voiceOver.update({ where: { id: flagged.id }, data: { status: "flagged" } });
      await db().voiceOver.update({ where: { id: review.id }, data: { status: "under_review" } });
      await db().voiceOver.update({ where: { id: removed.id }, data: { status: "removed", live: null } });

      const manifest = await voices.manifest("genesis", "en-asv");

      expect(manifest.items.map(i => i.id)).to.deep.equal([active.id]);
      expect(manifest.pending).to.equal(1);
    });

    it("changes its revision when a recording joins or leaves, and not otherwise", async () => {
      const { voiceOvers, voices } = setup();
      const [u1, u2] = [await createUser(db()), await createUser(db())];
      await agree(u1.id);
      await agree(u2.id);
      const first = await voiceOvers.submit({ userId: u1.id, ...genesis(1), audio: wav(2000) });
      const one = (await voices.manifest("genesis", "en-asv")).revision;
      expect((await voices.manifest("genesis", "en-asv")).revision).to.equal(one);

      await voiceOvers.submit({ userId: u2.id, ...genesis(2), audio: wav(2000) });
      const two = (await voices.manifest("genesis", "en-asv")).revision;
      expect(two).to.not.equal(one);

      await db().voiceOver.update({ where: { id: first.id }, data: { status: "removed", live: null } });
      expect((await voices.manifest("genesis", "en-asv")).revision).to.not.equal(two);
    });

    it("refuses a translation whose rights switch is off", async () => {
      const { voices } = setup({ rightsOn: () => false });
      const error = await rejection(voices.manifest("genesis", "en-asv"));
      expect(error).to.include({ status: 409, code: "offline_voices_unavailable" });
    });

    it("offers every real translation but Korean and our own seeded ones", async () => {
      const voices = createOfflineVoiceService({ db });
      for (const translation of translations) {
        if (translation.id === "kor-korean" || translation.source === "seeded") {
          const error = await rejection(voices.manifest("genesis", translation.id));
          expect(error.code, translation.id).to.equal("offline_voices_unavailable");
        } else {
          expect((await voices.manifest("genesis", translation.id)).items, translation.id).to.deep.equal([]);
        }
      }
    });

    it("answers not found for an unknown book or translation", async () => {
      const { voices } = setup();
      for (const [book, version] of [["nobook", "en-asv"], ["genesis", "xx-none"]]) {
        expect(await rejection(voices.manifest(book, version))).to.include({ status: 404, code: "not_found" });
      }
    });

    it("records who fetched which book", async () => {
      const { voices } = setup();
      const owner = await createUser(db());
      await voices.logFetch({ userId: owner.id, version: "en-asv", bookId: "genesis", items: 3 });
      const [entry] = await db().voiceManifestFetch.findMany();
      expect(entry).to.include({ userId: owner.id, version: "en-asv", bookId: "genesis", items: 3 });
    });
  });

  describe("recording agreement", () => {
    it("shows the current agreement, not yet accepted, then accepted", async () => {
      const { voiceOvers } = setup();
      const reader = await createUser(db());

      const before = await voiceOvers.agreement(reader.id);
      expect(before).to.include({ version: RECORDING_AGREEMENT.version, draft: true, accepted: false, acceptedAt: null });
      expect(before.body.length).to.be.greaterThan(0);

      const after = await voiceOvers.acceptAgreement(reader.id, RECORDING_AGREEMENT.version);
      expect(after.accepted).to.equal(true);
      expect(after.acceptedAt).to.be.a("string");
      expect(await db().recordingAgreement.count({ where: { userId: reader.id } })).to.equal(1);

      // Accepting twice keeps one record.
      await voiceOvers.acceptAgreement(reader.id, RECORDING_AGREEMENT.version);
      expect(await db().recordingAgreement.count({ where: { userId: reader.id } })).to.equal(1);
    });

    it("refuses acceptance of any version but the current one", async () => {
      const { voiceOvers } = setup();
      const reader = await createUser(db());
      try {
        await voiceOvers.acceptAgreement(reader.id, "an-older-version");
      } catch (error) {
        expect(error).to.be.instanceOf(VoiceOverError);
        expect(error).to.include({ status: 409, code: "agreement_outdated" });
        expect(await db().recordingAgreement.count()).to.equal(0);
        return;
      }
      throw new Error("expected the old version to be refused");
    });

    it("leaves recordings out of offline downloads until their reader agrees, and keeps them streaming", async () => {
      const { voiceOvers, voices } = setup();
      const [agreed, notYet] = [await createUser(db()), await createUser(db())];
      await voiceOvers.acceptAgreement(agreed.id, RECORDING_AGREEMENT.version);
      const kept = await voiceOvers.submit({ userId: agreed.id, ...genesis(1), audio: wav(2000) });
      const waiting = await voiceOvers.submit({ userId: notYet.id, ...genesis(2), audio: wav(2000) });

      expect((await voices.manifest("genesis", "en-asv")).items.map(i => i.id)).to.deep.equal([kept.id]);
      expect(await voiceOvers.audio(waiting.id, "offline")).to.equal(null);
      expect(await voiceOvers.audio(waiting.id)).to.not.equal(null);
      expect((await voiceOvers.listChapter({ version: "en-asv", book: "genesis", chapter: 1 })).map(v => v.id)).to.have.members([kept.id, waiting.id]);

      // Agreeing later brings in the recordings already made.
      await voiceOvers.acceptAgreement(notYet.id, RECORDING_AGREEMENT.version);
      expect((await voices.manifest("genesis", "en-asv")).items.map(i => i.id)).to.deep.equal([kept.id, waiting.id]);
      expect(await voiceOvers.audio(waiting.id, "offline")).to.not.equal(null);
    });

    it("with the dev test setting, includes recordings whose reader has not agreed", async () => {
      const { voiceOvers, voices } = setup({ requireAgreement: false });
      const reader = await createUser(db());
      const created = await voiceOvers.submit({ userId: reader.id, ...genesis(1), audio: wav(2000) });

      expect((await voices.manifest("genesis", "en-asv")).items.map(i => i.id)).to.deep.equal([created.id]);
      expect(await voiceOvers.audio(created.id, "offline")).to.not.equal(null);
    });

    it("takes a reader's recordings out of offline downloads when they withdraw, and back when they agree again", async () => {
      const { voiceOvers, voices } = setup();
      const reader = await createUser(db());
      await voiceOvers.acceptAgreement(reader.id, RECORDING_AGREEMENT.version);
      const created = await voiceOvers.submit({ userId: reader.id, ...genesis(1), audio: wav(2000) });
      const one = (await voices.manifest("genesis", "en-asv")).revision;

      const withdrawn = await voiceOvers.withdrawAgreement(reader.id);
      expect(withdrawn).to.include({ accepted: false, acceptedAt: null });
      const after = await voices.manifest("genesis", "en-asv");
      expect(after.items).to.deep.equal([]);
      expect(after.revision).to.not.equal(one);
      expect(await voiceOvers.audio(created.id, "offline")).to.equal(null);
      expect(await voiceOvers.audio(created.id)).to.not.equal(null);
      // The record of what was agreed stays.
      expect(await db().recordingAgreement.count({ where: { userId: reader.id, withdrawnAt: { not: null } } })).to.equal(1);

      await voiceOvers.acceptAgreement(reader.id, RECORDING_AGREEMENT.version);
      expect((await voices.manifest("genesis", "en-asv")).items.map(i => i.id)).to.deep.equal([created.id]);
    });

    it("counts only acceptances of the current version", async () => {
      const reader = await createUser(db());
      await db().recordingAgreement.create({ data: { userId: reader.id, version: "an-older-version" } });
      const { voiceOvers, voices } = setup();
      const created = await voiceOvers.submit({ userId: reader.id, ...genesis(1), audio: wav(2000) });

      expect((await voiceOvers.agreement(reader.id)).accepted).to.equal(false);
      expect((await voices.manifest("genesis", "en-asv")).items).to.deep.equal([]);
      expect(await voiceOvers.audio(created.id, "offline")).to.equal(null);
    });
  });
});

describe("Offline voice routes", () => {
  const ALICE = "7d444840-9dc0-11d1-b245-5ffdce74fad2";
  const token = `Bearer ${jwt.sign({ sub: ALICE }, process.env.ACCESS_TOKEN_SECRET as string)}`;
  const manifest = { format: "biblenprayer.voices.v1", revision: "abc123", totalBytes: 10, pending: 0, items: [{ id: "x" }] };

  function app({ voices, voiceOvers, limiter }: { voices?: Partial<OfflineVoiceService>; voiceOvers?: Partial<VoiceOverService>; limiter?: express.RequestHandler }) {
    const auth = createAuth({ rolesFor: async () => [] });
    const a = express();
    a.use(jsonBody);
    a.use(
      "/api/v1/store",
      createStoreRouter({
        store: {} as StoreService,
        voices: voices as OfflineVoiceService,
        auth,
        voicesLimiter: limiter ?? ((_req, _res, next) => next()),
      }),
    );
    a.use("/api/v1", createVoiceOverRouter({ service: voiceOvers as VoiceOverService, auth }));
    return a;
  }

  it("needs a signed-in reader", async () => {
    await request(app({})).get("/api/v1/store/books/genesis/voices").expect(401);
  });

  it("sends the manifest with its revision as ETag, and logs the fetch", async () => {
    const logged: unknown[] = [];
    const asked: unknown[] = [];
    const voices = {
      manifest: async (...args: unknown[]) => {
        asked.push(args);
        return manifest as never;
      },
      logFetch: async (entry: unknown) => {
        logged.push(entry);
      },
    };
    const res = await request(app({ voices })).get("/api/v1/store/books/genesis/voices?version=en-asv").set("Authorization", token).expect(200);
    expect(res.body.message).to.deep.equal(manifest);
    expect(res.headers.etag).to.equal('"abc123"');
    expect(res.headers["cache-control"]).to.equal("private, no-cache");
    expect(asked).to.deep.equal([["genesis", "en-asv"]]);
    expect(logged).to.deep.equal([{ userId: ALICE, version: "en-asv", bookId: "genesis", items: 1 }]);
  });

  it("answers 304 to a matching ETag and logs nothing", async () => {
    const logged: unknown[] = [];
    const voices = { manifest: async () => manifest as never, logFetch: async (e: unknown) => void logged.push(e) };
    await request(app({ voices })).get("/api/v1/store/books/genesis/voices").set("Authorization", token).set("If-None-Match", '"abc123"').expect(304);
    expect(logged).to.have.length(0);
  });

  it("defaults to the default translation", async () => {
    const asked: unknown[][] = [];
    const voices = { manifest: async (...args: unknown[]) => (asked.push(args), manifest as never), logFetch: async () => undefined };
    await request(app({ voices })).get("/api/v1/store/books/genesis/voices").set("Authorization", token).expect(200);
    expect(asked[0][1]).to.equal("en-asv");
  });

  it("passes on unknown books and switched-off translations with their codes", async () => {
    for (const error of [StoreErrors.bookNotFound(), StoreErrors.offlineVoicesUnavailable()]) {
      const voices = { manifest: async () => Promise.reject(error), logFetch: async () => undefined };
      const res = await request(app({ voices })).get("/api/v1/store/books/genesis/voices").set("Authorization", token).expect(error.status);
      expect(res.body).to.deep.equal({ message: error.message, code: error.code });
    }
  });

  it("limits how often one reader can fetch manifests", async () => {
    const voices = { manifest: async () => manifest as never, logFetch: async () => undefined };
    const a = app({ voices, limiter: manifestLimiter({ max: 2 }) });
    await request(a).get("/api/v1/store/books/genesis/voices").set("Authorization", token).expect(200);
    await request(a).get("/api/v1/store/books/genesis/voices").set("Authorization", token).expect(200);
    const res = await request(a).get("/api/v1/store/books/genesis/voices").set("Authorization", token).expect(429);
    expect(res.body.code).to.equal("rate_limited");
  });

  it("asks for the offline variant of a recording's audio, and refuses an unknown variant", async () => {
    const asked: unknown[][] = [];
    const voiceOvers = {
      audio: async (...args: unknown[]) => {
        asked.push(args);
        return { signedUrl: async () => "https://bucket.example/offline.m4a" } as never;
      },
    };
    const id = "0b3c3f0e-8f5a-4d8f-9a55-2f6f0e0b8f11";
    const res = await request(app({ voiceOvers })).get(`/api/v1/voice-overs/${id}/audio?variant=offline`).expect(307);
    expect(res.headers.location).to.equal("https://bucket.example/offline.m4a");
    await request(app({ voiceOvers })).get(`/api/v1/voice-overs/${id}/audio`).expect(307);
    expect(asked).to.deep.equal([
      [id, "offline"],
      [id, "original"],
    ]);
    await request(app({ voiceOvers })).get(`/api/v1/voice-overs/${id}/audio?variant=huge`).expect(400);
  });

  it("answers 404 when there is no offline copy to serve", async () => {
    const voiceOvers = { audio: async () => null };
    await request(app({ voiceOvers })).get("/api/v1/voice-overs/0b3c3f0e-8f5a-4d8f-9a55-2f6f0e0b8f11/audio?variant=offline").expect(404);
  });

  it("shows, accepts and withdraws the recording agreement for the signed-in reader", async () => {
    const calls: unknown[][] = [];
    const view = { version: "v1", draft: true, title: "t", body: ["b"], accepted: false, acceptedAt: null };
    const voiceOvers = {
      agreement: async (...args: unknown[]) => (calls.push(["agreement", ...args]), view),
      acceptAgreement: async (...args: unknown[]) => (calls.push(["accept", ...args]), { ...view, accepted: true }),
      withdrawAgreement: async (...args: unknown[]) => (calls.push(["withdraw", ...args]), view),
    };
    const a = app({ voiceOvers });
    await request(a).get("/api/v1/voice-overs/agreement").expect(401);
    await request(a).post("/api/v1/voice-overs/agreement").send({ version: "v1" }).expect(401);

    const shown = await request(a).get("/api/v1/voice-overs/agreement").set("Authorization", token).expect(200);
    expect(shown.body.message).to.deep.equal(view);
    expect(shown.headers["cache-control"]).to.equal("no-store");
    const accepted = await request(a).post("/api/v1/voice-overs/agreement").set("Authorization", token).send({ version: "v1" }).expect(200);
    expect(accepted.body.message.accepted).to.equal(true);
    await request(a).post("/api/v1/voice-overs/agreement").set("Authorization", token).send({}).expect(400);
    await request(a).delete("/api/v1/voice-overs/agreement").set("Authorization", token).expect(200);
    expect(calls).to.deep.equal([
      ["agreement", ALICE],
      ["accept", ALICE, "v1"],
      ["withdraw", ALICE],
    ]);
  });

  it("answers 409 with its code when the app sends an old agreement version", async () => {
    const voiceOvers = {
      acceptAgreement: async () => {
        throw new VoiceOverError(409, "agreement_outdated", "The recording agreement has changed. Read the new one and agree again.");
      },
    };
    const res = await request(app({ voiceOvers })).post("/api/v1/voice-overs/agreement").set("Authorization", token).send({ version: "old" }).expect(409);
    expect(res.body.code).to.equal("agreement_outdated");
  });
});
