import { expect } from "chai";
import { it } from "mocha";
import { ChapterRef, Verse } from "../src/models/bible.model";
import { VoiceOverError } from "../src/models/voice-over.model";
import { createVoiceOverService } from "../src/services/voice-over.service";
import { wav } from "./helpers/audio";
import { createUser, describeDb, tempStorage } from "./helpers/db";

/** Every chapter has verses 1–10. */
const readChapter = async (_: ChapterRef): Promise<Verse[]> =>
  Array.from({ length: 10 }, (_, i) => ({ verse: i + 1, text: `Verse ${i + 1}` }));

const genesis = (verse: number, chapter = 1) => ({ version: "en-asv", book: "genesis", chapter, verse });

async function rejection(promise: Promise<unknown>): Promise<VoiceOverError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof VoiceOverError) return error;
    throw error;
  }
  throw new Error("expected a VoiceOverError");
}

describeDb("Voice-over service", ({ db }) => {
  const setup = (limits = {}) => {
    const temp = tempStorage();
    const service = createVoiceOverService({ db, storage: temp.storage, readChapter, limits });
    return { service, ...temp };
  };

  it("stores a recording and lists it for the chapter with its contributor, never their email", async () => {
    const { service, files } = setup();
    const ruth = await createUser(db(), "Ruth");
    const other = await createUser(db());

    const created = await service.submit({ userId: ruth.id, ...genesis(1), audio: wav(3200) });

    expect(created).to.include({ book: "genesis", chapter: 1, verse: 1, status: "active", durationMs: 3200, mine: true });
    expect(created.audioUrl).to.equal(`/v1/voice-overs/${created.id}/audio`);
    expect(created.contributor).to.deep.equal({ id: ruth.id, name: "Ruth" });
    expect(files()).to.have.length(1);

    const [listed] = await service.listChapter({ version: "en-asv", book: "genesis", chapter: 1, viewerId: other.id });
    expect(listed).to.include({ id: created.id, mine: false, reportedByMe: false });
    expect(JSON.stringify(listed)).to.not.include("@example.com");
  });

  it("names a contributor without a display name 'A reader'", async () => {
    const { service } = setup();
    const anon = await createUser(db(), null);
    const created = await service.submit({ userId: anon.id, ...genesis(2), audio: wav(2000) });
    expect(created.contributor.name).to.equal("A reader");
  });

  it("gives a verse to the first reader only, and leaves no file behind for the second", async () => {
    const { service, files } = setup();
    const first = await createUser(db());
    const second = await createUser(db());
    await service.submit({ userId: first.id, ...genesis(3), audio: wav(2000) });

    const error = await rejection(service.submit({ userId: second.id, ...genesis(3), audio: wav(2000) }));

    expect(error.status).to.equal(409);
    expect(error.code).to.equal("verse_taken");
    expect(error.message).to.equal("This verse already has a voice-over contributed by another user.");
    expect(files()).to.have.length(1);
  });

  it("allows one voice-over per book, in any chapter or translation, and one in each other book", async () => {
    const { service } = setup();
    const user = await createUser(db());
    await service.submit({ userId: user.id, ...genesis(1), audio: wav(2000) });

    const sameChapter = await rejection(service.submit({ userId: user.id, ...genesis(5), audio: wav(2000) }));
    const otherChapter = await rejection(service.submit({ userId: user.id, ...genesis(1, 2), audio: wav(2000) }));
    const otherTranslation = await rejection(
      service.submit({ userId: user.id, version: "de-tkw", book: "genesis", chapter: 1, verse: 1, audio: wav(2000) }),
    );
    for (const error of [sameChapter, otherChapter, otherTranslation]) {
      expect(error.code).to.equal("book_limit");
      expect(error.message).to.equal("You have already contributed a voice-over for this book.");
    }

    const exodus = await service.submit({ userId: user.id, version: "en-asv", book: "exodus", chapter: 1, verse: 1, audio: wav(2000) });
    expect(exodus.book).to.equal("exodus");
    expect(await service.mine(user.id)).to.deep.include({ limit: 66, used: 2 });
  });

  it("lets exactly one of many simultaneous readers claim a verse", async () => {
    const { service, files } = setup();
    const readers = await Promise.all(Array.from({ length: 8 }, () => createUser(db())));

    const results = await Promise.allSettled(readers.map(r => service.submit({ userId: r.id, ...genesis(7), audio: wav(1500) })));

    expect(results.filter(r => r.status === "fulfilled")).to.have.length(1);
    const failures = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(failures.map(f => (f.reason as VoiceOverError).code)).to.deep.equal(Array(7).fill("verse_taken"));
    expect(await db().voiceOver.count()).to.equal(1);
    expect(files()).to.have.length(1);
  });

  it("lets one reader's simultaneous submissions in one book store only one", async () => {
    const { service } = setup();
    const user = await createUser(db());

    const results = await Promise.allSettled([4, 5, 6, 8].map(v => service.submit({ userId: user.id, ...genesis(v), audio: wav(1500) })));

    expect(results.filter(r => r.status === "fulfilled")).to.have.length(1);
    expect(await db().voiceOver.count({ where: { userId: user.id } })).to.equal(1);
  });

  it("refuses verses, books and translations that do not exist", async () => {
    const { service } = setup();
    const user = await createUser(db());
    for (const ref of [genesis(11), genesis(1, 51), { ...genesis(1), book: "enoch" }, { ...genesis(1), version: "xx-none" }]) {
      const error = await rejection(service.submit({ userId: user.id, ...ref, audio: wav(1500) }));
      expect(error.status, JSON.stringify(ref)).to.equal(404);
    }
  });

  it("checks the recording itself: format, length and size", async () => {
    const { service, files } = setup({ maxBytes: 600_000, maxMs: 30_000, minMs: 1000 });
    const user = await createUser(db());

    const notAudio = await rejection(service.submit({ userId: user.id, ...genesis(1), audio: Buffer.from("hello") }));
    expect([notAudio.status, notAudio.code]).to.deep.equal([400, "invalid_audio"]);

    const tooShort = await rejection(service.submit({ userId: user.id, ...genesis(1), audio: wav(400) }));
    expect([tooShort.status, tooShort.code]).to.deep.equal([400, "audio_too_short"]);

    const tooLong = await rejection(service.submit({ userId: user.id, ...genesis(1), audio: wav(31_000, { rate: 8000 }) }));
    expect([tooLong.status, tooLong.code]).to.deep.equal([400, "audio_too_long"]);

    const tooBig = await rejection(service.submit({ userId: user.id, ...genesis(1), audio: wav(20_000) }));
    expect([tooBig.status, tooBig.code]).to.deep.equal([413, "audio_too_large"]);

    expect(files()).to.have.length(0);
    expect(await db().voiceOver.count()).to.equal(0);
  });

  it("counts one report per listener, never the contributor's own", async () => {
    const { service } = setup();
    const reader = await createUser(db());
    const listener = await createUser(db());
    const vo = await service.submit({ userId: reader.id, ...genesis(1), audio: wav(2000) });

    const result = await service.report({ voiceOverId: vo.id, reporterId: listener.id, reason: "unclear" });
    expect(result).to.deep.equal({ reportCount: 1, status: "active" });

    const again = await rejection(service.report({ voiceOverId: vo.id, reporterId: listener.id, reason: "profanity" }));
    expect([again.status, again.code, again.message]).to.deep.equal([409, "already_reported", "You have already reported this voice-over."]);

    const own = await rejection(service.report({ voiceOverId: vo.id, reporterId: reader.id, reason: "other" }));
    expect([own.status, own.code]).to.deep.equal([403, "own_voice_over"]);

    const [listed] = await service.listChapter({ version: "en-asv", book: "genesis", chapter: 1, viewerId: listener.id });
    expect(listed.reportedByMe).to.equal(true);
  });

  it("keeps an explanation only for 'Other'", async () => {
    const { service } = setup();
    const reader = await createUser(db());
    const [a, b] = [await createUser(db()), await createUser(db())];
    const vo = await service.submit({ userId: reader.id, ...genesis(1), audio: wav(2000) });

    await service.report({ voiceOverId: vo.id, reporterId: a.id, reason: "other", description: "  Music plays over it  " });
    await service.report({ voiceOverId: vo.id, reporterId: b.id, reason: "profanity", description: "ignored" });

    const rows = await db().voiceOverReport.findMany({ orderBy: { createdAt: "asc" } });
    expect(rows.map(r => r.description)).to.deep.equal(["Music plays over it", null]);
  });

  it("flags a voice-over for review on its sixth report and keeps it playable", async () => {
    const { service } = setup();
    const reader = await createUser(db());
    const vo = await service.submit({ userId: reader.id, ...genesis(1), audio: wav(2000) });
    const listeners = await Promise.all(Array.from({ length: 6 }, () => createUser(db())));

    for (const l of listeners.slice(0, 5)) await service.report({ voiceOverId: vo.id, reporterId: l.id, reason: "unclear" });
    expect((await db().voiceOver.findUniqueOrThrow({ where: { id: vo.id } })).status).to.equal("active");

    const sixth = await service.report({ voiceOverId: vo.id, reporterId: listeners[5].id, reason: "unclear" });

    expect(sixth).to.deep.equal({ reportCount: 6, status: "flagged" });
    const actions = await db().moderationAction.findMany({ where: { voiceOverId: vo.id } });
    expect(actions.map(a => [a.action, a.actorId])).to.deep.equal([["flagged", null]]);
    const [listed] = await service.listChapter({ version: "en-asv", book: "genesis", chapter: 1 });
    expect(listed.status).to.equal("flagged");
    expect(await service.audio(vo.id)).to.not.equal(null);
  });

  it("flags once and counts every report when many listeners report at the same moment", async () => {
    const { service } = setup();
    const reader = await createUser(db());
    const vo = await service.submit({ userId: reader.id, ...genesis(1), audio: wav(2000) });
    const listeners = await Promise.all(Array.from({ length: 9 }, () => createUser(db())));

    await Promise.all(listeners.map(l => service.report({ voiceOverId: vo.id, reporterId: l.id, reason: "inappropriate" })));

    const row = await db().voiceOver.findUniqueOrThrow({ where: { id: vo.id } });
    expect([row.reportCount, row.status]).to.deep.equal([9, "flagged"]);
    expect(await db().moderationAction.count({ where: { voiceOverId: vo.id, action: "flagged" } })).to.equal(1);
  });

  it("hides a removed voice-over, frees its verse for others and its book for the reader", async () => {
    const { service } = setup();
    const reader = await createUser(db());
    const next = await createUser(db());
    const vo = await service.submit({ userId: reader.id, ...genesis(1), audio: wav(2000) });

    await db().voiceOver.update({ where: { id: vo.id }, data: { status: "removed", live: null, removedAt: new Date() } });

    expect(await service.listChapter({ version: "en-asv", book: "genesis", chapter: 1 })).to.deep.equal([]);
    expect(await service.audio(vo.id)).to.equal(null);
    const reclaimed = await service.submit({ userId: next.id, ...genesis(1), audio: wav(2000) });
    expect(reclaimed.contributor.id).to.equal(next.id);
    await service.submit({ userId: reader.id, ...genesis(2), audio: wav(2000) });
    const reportRemoved = await rejection(service.report({ voiceOverId: vo.id, reporterId: next.id, reason: "unclear" }));
    expect(reportRemoved.status).to.equal(404);
  });

  it("counts voiced verses per book for a translation's progress", async () => {
    const { service } = setup();
    const [a, b, c] = await Promise.all([createUser(db()), createUser(db()), createUser(db())]);
    await service.submit({ userId: a.id, ...genesis(1), audio: wav(2000) });
    await service.submit({ userId: b.id, ...genesis(2), audio: wav(2000) });
    await service.submit({ userId: c.id, version: "de-tkw", book: "genesis", chapter: 1, verse: 1, audio: wav(2000) });

    const progress = await service.progress("en-asv");

    expect(progress).to.deep.include({ version: "en-asv", totalVerses: 31102, voicedVerses: 2 });
    expect(progress.books.find(x => x.id === "genesis")).to.deep.equal({ id: "genesis", verses: 1533, voiced: 2 });
    expect(progress.books.find(x => x.id === "exodus")!.voiced).to.equal(0);
  });
});
