import { expect } from "chai";
import { beforeEach, it } from "mocha";
import { PrayerRequestError } from "../src/models/prayer-request.model";
import { createPrayerRequestService } from "../src/services/prayer-request.service";
import { wav } from "./helpers/audio";
import { createUser, describeDb, tempStorage } from "./helpers/db";

describeDb("Prayer request service", ({ db }) => {
  let clock = new Date("2026-12-06T12:00:00.000Z");
  const service = () => createPrayerRequestService({ db, now: () => clock });

  beforeEach(() => {
    clock = new Date("2026-12-06T12:00:00.000Z");
  });

  async function create(
    ownerId: string,
    input: Partial<{ title: string; category: string; text: string; anonymous: boolean }> = {},
  ) {
    return service().create({
      ownerId,
      title: input.title ?? "Please pray for my family",
      category: input.category ?? "Family",
      text: input.text ?? "We need strength.",
      anonymous: input.anonymous ?? false,
    });
  }

  it("creates a durable thread and its initial 24-hour round", async () => {
    const owner = await createUser(db(), "Private Reader");
    await db().user.update({ where: { id: owner.id }, data: { city: "Davao", country: "Philippines" } });

    const prayer = await create(owner.id, { anonymous: true, category: "Care for a parent" });
    const thread = await db().prayerRequest.findUniqueOrThrow({ where: { id: prayer.id }, include: { rounds: true } });

    expect(prayer.requester).to.deep.equal({ name: "Anonymous", location: "" });
    expect(prayer.roundId).to.be.a("string").and.not.equal("");
    expect(prayer.expiresAt).to.equal("2026-12-07T12:00:00.000Z");
    expect(thread).to.include({ ownerId: owner.id, text: "We need strength.", category: "Care for a parent" });
    expect(thread.rounds).to.have.lengthOf(1);
    expect(thread.rounds[0]).to.deep.include({
      id: prayer.roundId,
      number: 1,
      startedAt: clock,
      expiresAt: new Date("2026-12-07T12:00:00.000Z"),
      status: "active",
    });
  });

  it("returns active rounds on the wall and searches title, text, category, public author, and public place", async () => {
    const owner = await createUser(db(), "Grace Reader");
    await db().user.update({ where: { id: owner.id }, data: { city: "Cebu", country: "Philippines" } });
    await create(owner.id, { title: "Interview tomorrow", category: "Work transition", text: "Please pray for peace." });

    for (const query of ["interview", "peace", "transition", "grace", "cebu"]) {
      const wall = await service().wall({
        viewerId: owner.id,
        q: query,
        sort: "newest",
        saved: false,
        notPrayedToday: false,
        page: 1,
        pageSize: 50,
      });
      expect(wall.items.map(item => item.title), query).to.deep.equal(["Interview tomorrow"]);
    }
  });

  it("does not search anonymous owners' private profile fields", async () => {
    const owner = await createUser(db(), "Private Reader");
    await db().user.update({ where: { id: owner.id }, data: { city: "Manila", country: "Philippines" } });
    await create(owner.id, { anonymous: true, title: "Private concern" });

    const wall = await service().wall({
      viewerId: owner.id,
      q: "manila",
      sort: "newest",
      saved: false,
      notPrayedToday: false,
      page: 1,
      pageSize: 50,
    });

    expect(wall.items).to.deep.equal([]);
  });

  it("retains an expired thread for its owner while excluding its expired round from the wall", async () => {
    const owner = await createUser(db());
    const created = await create(owner.id, { text: "This text must be retained." });
    clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);

    const wall = await service().wall({
      viewerId: owner.id,
      q: "",
      sort: "endingSoon",
      saved: false,
      notPrayedToday: true,
      page: 1,
      pageSize: 50,
    });
    const mine = await service().mine({ ownerId: owner.id, page: 1, pageSize: 50 });

    const active = await service().mine({ ownerId: owner.id, activeOnly: true, page: 1, pageSize: 50 });
    expect(active.items).to.be.empty;
    expect(active.total).to.equal(0);
    expect(wall.items).to.deep.equal([]);
    expect(mine.items).to.have.lengthOf(1);
    expect(mine.items[0]).to.deep.include({
      id: created.id,
      roundId: created.roundId,
      status: "expired",
      text: "This text must be retained.",
    });
    expect(await db().prayerRequest.findUnique({ where: { id: created.id } })).to.not.equal(null);
  });

  it("documents R1 zero-count behavior for both count filters and saved/not-prayed filters", async () => {
    const owner = await createUser(db());
    await create(owner.id);

    const zero = await service().wall({
      viewerId: owner.id,
      q: "",
      sort: "newest",
      saved: false,
      notPrayedToday: true,
      minPrayerCount: 0,
      maxPrayerCount: 0,
      page: 1,
      pageSize: 50,
    });
    const minimumOne = await service().wall({
      viewerId: owner.id,
      q: "",
      sort: "newest",
      saved: false,
      notPrayedToday: false,
      minPrayerCount: 1,
      page: 1,
      pageSize: 50,
    });
    const saved = await service().wall({
      viewerId: owner.id,
      q: "",
      sort: "newest",
      saved: true,
      notPrayedToday: false,
      page: 1,
      pageSize: 50,
    });

    expect(zero.total).to.equal(1);
    expect(minimumOne.total).to.equal(0);
    expect(saved.total).to.equal(0);
  });

  it("uses stable ID tie-breaking for equal-timestamp pages", async () => {
    const owner = await createUser(db());
    const created = await Promise.all([create(owner.id, { title: "One" }), create(owner.id, { title: "Two" }), create(owner.id, { title: "Three" })]);
    const expected = created.map(item => item.roundId).sort().reverse();

    const first = await service().wall({
      viewerId: owner.id,
      q: "",
      sort: "newest",
      saved: false,
      notPrayedToday: false,
      page: 1,
      pageSize: 2,
    });
    const second = await service().wall({
      viewerId: owner.id,
      q: "",
      sort: "newest",
      saved: false,
      notPrayedToday: false,
      page: 2,
      pageSize: 2,
    });

    expect([...first.items, ...second.items].map(item => item.roundId)).to.deep.equal(expected);
    expect(first.total).to.equal(3);
  });

  it("enforces MAXOPEN for zero, one, two, and three existing open requests", async () => {
    const owner = await createUser(db());

    await create(owner.id, { title: "Zero existing" });
    await create(owner.id, { title: "One existing" });
    await create(owner.id, { title: "Two existing" });

    let error: unknown;
    try {
      await create(owner.id, { title: "Three existing" });
    } catch (caught) {
      error = caught;
    }

    expect(error).to.be.instanceOf(PrayerRequestError);
    expect(error).to.include({ status: 409, code: "open_request_limit" });
    expect(await db().prayerRound.count({ where: { request: { ownerId: owner.id } } })).to.equal(3);
  });

  it("does not count expired rounds toward MAXOPEN and isolates each owner's cap", async () => {
    const firstOwner = await createUser(db());
    const secondOwner = await createUser(db());
    await Promise.all([create(firstOwner.id), create(firstOwner.id), create(firstOwner.id)]);

    clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);
    const afterExpiry = await create(firstOwner.id, { title: "Available after expiry" });
    const secondOwnerRequest = await create(secondOwner.id, { title: "Another owner's first request" });

    expect(afterExpiry.title).to.equal("Available after expiry");
    expect(secondOwnerRequest.title).to.equal("Another owner's first request");
  });

  it("serializes concurrent creation for one owner so no more than three rounds are created", async () => {
    const owner = await createUser(db());
    const results = await Promise.allSettled([
      create(owner.id, { title: "Concurrent one" }),
      create(owner.id, { title: "Concurrent two" }),
      create(owner.id, { title: "Concurrent three" }),
      create(owner.id, { title: "Concurrent four" }),
    ]);

    expect(results.filter(result => result.status === "fulfilled")).to.have.lengthOf(3);
    const rejected = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    expect(rejected).to.have.lengthOf(1);
    expect(rejected[0].reason).to.include({ status: 409, code: "open_request_limit" });
    expect(await db().prayerRound.count({ where: { request: { ownerId: owner.id } } })).to.equal(3);
  });

  it("deduplicates Wall categories without exposing requester identity", async () => {
    const firstOwner = await createUser(db(), "First reader");
    const secondOwner = await createUser(db(), "Second reader");
    await create(firstOwner.id, { category: "Care" });
    await create(secondOwner.id, { category: "Care", anonymous: true });

    const wall = await service().wall({
      viewerId: firstOwner.id,
      q: "",
      sort: "newest",
      saved: false,
      notPrayedToday: false,
      page: 1,
      pageSize: 50,
    });

    expect(wall.categories).to.deep.equal(["Care"]);
    expect(wall.items.find(item => item.anonymous)?.requester).to.deep.equal({ name: "Anonymous", location: "" });
  });

  it("returns completed history grouped by durable request, with ordered rounds and retained text", async () => {
    const owner = await createUser(db());
    const created = await create(owner.id, { title: "Keep this request", text: "Keep this text.", anonymous: true });
    await db().prayerRound.create({
      data: {
        requestId: created.id,
        number: 2,
        startedAt: new Date(clock.getTime() + 60 * 60 * 1000),
        expiresAt: new Date(clock.getTime() + 25 * 60 * 60 * 1000),
      },
    });
    clock = new Date(clock.getTime() + 26 * 60 * 60 * 1000);

    const history = await service().history({ ownerId: owner.id, page: 1, pageSize: 20 });

    expect(history).to.deep.include({ total: 1, page: 1, pageSize: 20 });
    expect(history.items[0]).to.include({
      id: created.id,
      title: "Keep this request",
      text: "Keep this text.",
      anonymous: true,
      people: 0,
      answered: false,
      postedToday: false,
    });
    expect(history.items[0].rounds.map(round => round.roundNumber)).to.deep.equal([1, 2]);
    for (const round of history.items[0].rounds) {
      expect(round).to.deep.include({ status: "expired", prayerCount: 0, answeredAt: null, prayers: [] });
    }
    expect(history.items[0]).to.not.have.any.keys("ownerId", "requester", "owner");
  });

  it("paginates completed history by request and does not expose another owner's history", async () => {
    const owner = await createUser(db());
    const stranger = await createUser(db());
    await Promise.all([create(owner.id, { title: "First" }), create(owner.id, { title: "Second" }), create(owner.id, { title: "Third" })]);
    await create(stranger.id, { title: "Private to stranger" });
    clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);

    const first = await service().history({ ownerId: owner.id, page: 1, pageSize: 2 });
    const second = await service().history({ ownerId: owner.id, page: 2, pageSize: 2 });
    const strangerHistory = await service().history({ ownerId: stranger.id, page: 1, pageSize: 20 });

    expect(first.total).to.equal(3);
    expect([...first.items, ...second.items].map(item => item.id)).to.have.members(
      (await service().mine({ ownerId: owner.id, page: 1, pageSize: 50 })).items.map(item => item.id),
    );
    expect(strangerHistory.items.map(item => item.title)).to.deep.equal(["Private to stranger"]);
  });
  it("retains the same participant across rounds and removes audio at its individual deadline", async () => {
    const { storage, files } = tempStorage();
    const prayers = createPrayerRequestService({ db, now: () => clock, storage });
    const owner = await createUser(db());
    const partner = await createUser(db());
    const thread = await prayers.createVoice({ ownerId: owner.id, title: "Family", category: "Care", anonymous: true }, wav(3000));
    clock = new Date(clock.getTime() + 3600000);
    const attempts = await Promise.allSettled([1, 2].map(() => prayers.reply(thread.id, thread.roundId, partner.id, wav(2000))));
    expect(attempts.filter(a => a.status === "fulfilled")).to.have.length(1);
    const mine = await prayers.mine({ ownerId: owner.id, page: 1, pageSize: 50 });
    const voice = mine.items[0].prayers[0];
    expect(mine.items[0].prayerCount).to.equal(1);
    await prayers.save(thread.id, partner.id, true);
    const query = { viewerId: partner.id, sort: "newest" as const, saved: true, notPrayedToday: false, page: 1, pageSize: 50, minPrayerCount: 1 };
    expect((await prayers.wall(query)).total).to.equal(1);
    expect((await prayers.wall({ ...query, notPrayedToday: true })).total).to.equal(0);
    clock = new Date(thread.expiresAt);
    await prayers.purgeExpiredAudio();
    expect(files()).to.have.length(1);
    expect((await prayers.audio(voice.id, owner.id, true)).bytes).to.deep.equal(wav(2000));
    const reopened = await prayers.reopen(thread.id, owner.id);
    expect(reopened.roundNumber).to.equal(2);
    expect(reopened.prayerCount).to.equal(0);
    await prayers.reply(thread.id, reopened.roundId, partner.id, wav(1000));
    const history = await prayers.history({ ownerId: owner.id, page: 1, pageSize: 50 });
    expect(history.items[0].people).to.equal(1);
    expect(history.items[0].rounds).to.have.length(2);
    clock = new Date(voice.audioExpiresAt);
    await prayers.purgeExpiredAudio();
    expect(files()).to.have.length(1);
    await prayers.answered(thread.id, owner.id);
    expect((await prayers.wall(query)).total).to.equal(0);
    expect((await prayers.history({ ownerId: owner.id, page: 1, pageSize: 50 })).items[0].answered).to.equal(true);
    clock = new Date(reopened.expiresAt);
    await prayers.purgeExpiredAudio();
    expect(files()).to.be.empty;
  });
});
