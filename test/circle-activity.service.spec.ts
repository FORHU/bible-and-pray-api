import { expect } from "chai";
import { it } from "mocha";
import { CircleError } from "../src/models/circle.model";
import { createCircleService } from "../src/services/circle.service";
import { createCirclePrayerService } from "../src/services/circle-prayer.service";
import { createCircleActivityService } from "../src/services/circle-activity.service";
import { createUser, describeDb } from "./helpers/db";

describeDb("Circle activity feed service", ({ db }) => {
  const circles = createCircleService({ db });
  const board = createCirclePrayerService({ db });
  const feed = createCircleActivityService({ db });

  async function circle(ownerId: string, visibility: "public" | "private" = "public") {
    return circles.create({
      ownerId,
      name: "Davao Bible Study",
      visibility,
      language: "English",
      country: "Philippines",
    });
  }

  async function join(circleId: string, userId: string) {
    await circles.joinPublic(circleId, userId);
  }

  async function removeMembership(circleId: string, userId: string) {
    await db().circleMembership.update({
      where: { circleId_userId: { circleId, userId } },
      data: { status: "removed", leftAt: new Date() },
    });
  }

  async function rejectWith(operation: Promise<unknown>, status: number, code: string) {
    let caught: unknown;
    try {
      await operation;
    } catch (error) {
      caught = error;
    }
    expect(caught).to.be.instanceOf(CircleError);
    expect(caught).to.include({ status, code });
  }

  it("creates exactly one activity when a request is posted, with all the fields the feed needs", async () => {
    const owner = await createUser(db(), "Pastor Ben");
    const created = await circle(owner.id);

    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Strength for Sunday" });
    const page = await feed.list({ circleId: created.id, userId: owner.id, page: 1, pageSize: 20 });

    expect(await db().circleActivity.count({ where: { requestId: request.id } })).to.equal(1);
    expect(page.total).to.equal(1);
    expect(page.items[0]).to.deep.include({
      circleId: created.id,
      kind: "prayer_asked",
      actorId: owner.id,
      actorName: "Pastor Ben",
      requestId: request.id,
      message: "Strength for Sunday",
    });
    expect(page.items[0].id).to.be.a("string");
    expect(page.items[0].createdAt).to.be.a("string");
  });

  it("creates exactly one activity when a member successfully prays, naming the request's author", async () => {
    const owner = await createUser(db(), "Pastor Ben");
    const member = await createUser(db(), "Maria Santos");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Strength for Sunday" });

    await board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id });
    const page = await feed.list({ circleId: created.id, userId: owner.id, page: 1, pageSize: 20 });

    const prayed = page.items.find((item) => item.kind === "prayer_answered");
    expect(prayed).to.deep.include({
      circleId: created.id,
      kind: "prayer_answered",
      actorId: member.id,
      actorName: "Maria Santos",
      requestId: request.id,
      message: "Pastor Ben's request",
    });
    expect(page.total).to.equal(2);
    expect(await db().circleActivity.count({ where: { requestId: request.id, kind: "prayer_answered" } })).to.equal(1);
  });

  it("does not create a second activity for a duplicate prayer mark", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Pray for me" });

    await board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id });
    await board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id });
    await board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id });

    expect(
      await db().circleActivity.count({ where: { requestId: request.id, kind: "prayer_answered" } }),
    ).to.equal(1);
    expect(await db().circlePrayerMark.count({ where: { requestId: request.id } })).to.equal(1);
  });

  it("creates no activity for a rejected self-prayer attempt", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);
    const request = await board.create({ circleId: created.id, userId: owner.id, title: "My own request" });

    let caught: unknown;
    try {
      await board.prayFor({ circleId: created.id, userId: owner.id, requestId: request.id });
    } catch (error) {
      caught = error;
    }

    expect(caught).to.exist;
    expect(await db().circleActivity.count({ where: { requestId: request.id, kind: "prayer_answered" } })).to.equal(0);
    expect(await db().circlePrayerMark.count({ where: { requestId: request.id } })).to.equal(0);
  });

  it("orders the feed newest first and paginates it", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);
    for (let i = 1; i <= 5; i++) {
      await board.create({ circleId: created.id, userId: owner.id, title: `Request ${i}` });
    }

    const firstPage = await feed.list({ circleId: created.id, userId: owner.id, page: 1, pageSize: 2 });
    const secondPage = await feed.list({ circleId: created.id, userId: owner.id, page: 2, pageSize: 2 });

    expect(firstPage.total).to.equal(5);
    expect(firstPage.items.map((item) => item.message)).to.deep.equal(["Request 5", "Request 4"]);
    expect(secondPage.items.map((item) => item.message)).to.deep.equal(["Request 3", "Request 2"]);
  });

  it("requires active membership to read the feed, even for a public Circle", async () => {
    const owner = await createUser(db(), "Owner");
    const outsider = await createUser(db(), "Visitor");
    const created = await circle(owner.id);
    await board.create({ circleId: created.id, userId: owner.id, title: "Members only" });

    await rejectWith(
      feed.list({ circleId: created.id, userId: outsider.id, page: 1, pageSize: 20 }),
      404,
      "circle_not_found",
    );
  });

  it("hides a private Circle's feed from non-members without revealing it exists", async () => {
    const owner = await createUser(db(), "Owner");
    const outsider = await createUser(db(), "Visitor");
    const created = await circle(owner.id, "private");

    await rejectWith(
      feed.list({ circleId: created.id, userId: outsider.id, page: 1, pageSize: 20 }),
      404,
      "circle_not_found",
    );
  });

  it("revokes a removed member's access to the feed immediately", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    await board.create({ circleId: created.id, userId: owner.id, title: "Still here" });

    await removeMembership(created.id, member.id);

    await rejectWith(
      feed.list({ circleId: created.id, userId: member.id, page: 1, pageSize: 20 }),
      404,
      "circle_not_found",
    );
  });

  it("keeps each Circle's feed isolated from every other Circle", async () => {
    const owner = await createUser(db(), "Owner");
    const first = await circle(owner.id);
    const second = await circle(owner.id);
    await board.create({ circleId: first.id, userId: owner.id, title: "Only in the first Circle" });
    await board.create({ circleId: second.id, userId: owner.id, title: "Only in the second Circle" });

    const firstFeed = await feed.list({ circleId: first.id, userId: owner.id, page: 1, pageSize: 20 });
    const secondFeed = await feed.list({ circleId: second.id, userId: owner.id, page: 1, pageSize: 20 });

    expect(firstFeed.items.map((item) => item.message)).to.deep.equal(["Only in the first Circle"]);
    expect(secondFeed.items.map((item) => item.message)).to.deep.equal(["Only in the second Circle"]);
  });

  it("leaves the existing Circle prayer board and global Prayer Wall completely unaffected", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    const before = await Promise.all([
      db().prayerRequest.count(),
      db().prayerRound.count(),
      db().prayerParticipant.count(),
      db().prayerSave.count(),
    ]);

    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Board behavior check" });
    await board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id });
    const saved = await board.toggleSaved({ circleId: created.id, userId: member.id, requestId: request.id });
    const page = await board.list({ circleId: created.id, userId: owner.id, page: 1, pageSize: 20 });

    const after = await Promise.all([
      db().prayerRequest.count(),
      db().prayerRound.count(),
      db().prayerParticipant.count(),
      db().prayerSave.count(),
    ]);

    expect(saved).to.deep.equal({ savedByMe: true });
    expect(page.items[0]).to.deep.include({ prayedCount: 1, prayedByMe: false, title: "Board behavior check" });
    expect(await db().circleActivity.count({ where: { requestId: request.id } })).to.equal(2);
    expect(after).to.deep.equal(before);
  });
});
