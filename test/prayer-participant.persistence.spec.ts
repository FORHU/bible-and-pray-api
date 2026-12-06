import { randomUUID } from "crypto";
import { expect } from "chai";
import { it } from "mocha";
import { createPrayerRequestService } from "../src/services/prayer-request.service";
import { createUser, describeDb } from "./helpers/db";

describeDb("Prayer participant persistence", ({ db }) => {
  const startedAt = new Date("2026-12-06T12:00:00.000Z");
  const service = (now = startedAt) => createPrayerRequestService({ db, now: () => now });

  async function createRequest(ownerId: string) {
    return service().create({
      ownerId,
      title: "Please pray",
      category: "Family",
      text: "Please pray for my family.",
      anonymous: true,
    });
  }

  it("creates a participant with an opaque ID for a request and account", async () => {
    const owner = await createUser(db());
    const contributor = await createUser(db());
    const request = await createRequest(owner.id);

    const participant = await db().prayerParticipant.create({
      data: { requestId: request.id, accountId: contributor.id },
    });

    expect(participant.id).to.match(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(participant.id).to.not.equal(contributor.id);
    expect(participant).to.include({ requestId: request.id, accountId: contributor.id });
  });

  it("rejects a duplicate request and account without creating a second participant", async () => {
    const owner = await createUser(db());
    const contributor = await createUser(db());
    const request = await createRequest(owner.id);
    const data = { requestId: request.id, accountId: contributor.id };
    await db().prayerParticipant.create({ data });

    let error: unknown;
    try {
      await db().prayerParticipant.create({ data });
    } catch (caught) {
      error = caught;
    }

    expect(error).to.have.property("code", "P2002");
    expect(await db().prayerParticipant.count({ where: data })).to.equal(1);
  });

  it("gives the same account distinct participants in different requests", async () => {
    const owner = await createUser(db());
    const contributor = await createUser(db());
    const first = await createRequest(owner.id);
    const second = await createRequest(owner.id);

    const firstParticipant = await db().prayerParticipant.create({
      data: { requestId: first.id, accountId: contributor.id },
    });
    const secondParticipant = await db().prayerParticipant.create({
      data: { requestId: second.id, accountId: contributor.id },
    });

    expect(firstParticipant.id).to.not.equal(secondParticipant.id);
    expect(firstParticipant.requestId).to.equal(first.id);
    expect(secondParticipant.requestId).to.equal(second.id);
  });

  it("reuses the request-scoped participant after a later round is added", async () => {
    const owner = await createUser(db());
    const contributor = await createUser(db());
    const request = await createRequest(owner.id);
    const data = { requestId: request.id, accountId: contributor.id };
    const participant = await db().prayerParticipant.create({ data });
    const secondStart = new Date(startedAt.getTime() + 24 * 60 * 60 * 1000);

    await db().prayerRound.create({
      data: {
        requestId: request.id,
        number: 2,
        startedAt: secondStart,
        expiresAt: new Date(secondStart.getTime() + 24 * 60 * 60 * 1000),
      },
    });
    const reused = await db().prayerParticipant.findUniqueOrThrow({ where: { requestId_accountId: data } });
    const rounds = await db().prayerRound.findMany({ where: { requestId: request.id }, orderBy: { number: "asc" } });

    expect(reused.id).to.equal(participant.id);
    expect(rounds.map(round => round.number)).to.deep.equal([1, 2]);
  });

  it("rejects participants with a missing request or account", async () => {
    const owner = await createUser(db());
    const contributor = await createUser(db());
    const request = await createRequest(owner.id);
    const attempts = [
      { requestId: randomUUID(), accountId: contributor.id },
      { requestId: request.id, accountId: randomUUID() },
    ];

    for (const data of attempts) {
      let error: unknown;
      try {
        await db().prayerParticipant.create({ data });
      } catch (caught) {
        error = caught;
      }
      expect(error).to.have.property("code", "P2003");
    }
  });

  it("does not expose a seeded participant's account ID in existing Prayer responses", async () => {
    const owner = await createUser(db());
    const contributor = await createUser(db());
    const request = await createRequest(owner.id);
    await db().prayerParticipant.create({ data: { requestId: request.id, accountId: contributor.id } });

    const wall = await service().wall({
      viewerId: contributor.id,
      sort: "newest",
      saved: false,
      notPrayedToday: false,
      page: 1,
      pageSize: 50,
    });
    const mine = await service().mine({ ownerId: owner.id, page: 1, pageSize: 50 });
    const history = await service(new Date(startedAt.getTime() + 24 * 60 * 60 * 1000))
      .history({ ownerId: owner.id, page: 1, pageSize: 50 });

    expect(wall.items).to.have.lengthOf(1);
    expect(mine.items).to.have.lengthOf(1);
    expect(history.items).to.have.lengthOf(1);
    for (const response of [wall, mine, history]) {
      const json = JSON.stringify(response);
      expect(json).to.not.contain(contributor.id);
      expect(json).to.not.contain("accountId");
    }
  });
});
