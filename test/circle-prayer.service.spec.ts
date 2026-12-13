import { expect } from "chai";
import { it } from "mocha";
import { CircleError } from "../src/models/circle.model";
import { CirclePrayerError } from "../src/models/circle-prayer.model";
import { createCircleService } from "../src/services/circle.service";
import { createCirclePrayerService } from "../src/services/circle-prayer.service";
import { createCircleActivityService } from "../src/services/circle-activity.service";
import { createUser, describeDb } from "./helpers/db";

describeDb("Circle prayer board service", ({ db }) => {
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

  async function promoteToAdmin(circleId: string, userId: string) {
    await db().circleMembership.update({
      where: { circleId_userId: { circleId, userId } },
      data: { role: "admin" },
    });
  }

  async function rejectWith(operation: Promise<unknown>, status: number, code: string) {
    let caught: unknown;
    try {
      await operation;
    } catch (error) {
      caught = error;
    }
    expect(caught).to.satisfy((e: unknown) => e instanceof CircleError || e instanceof CirclePrayerError);
    expect(caught).to.include({ status, code });
  }

  it("creates and retrieves requests, newest first, with counts and viewer flags", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);

    const first = await board.create({ circleId: created.id, userId: owner.id, title: "  Strength for Sunday  " });
    const second = await board.create({ circleId: created.id, userId: member.id, title: "Safe travel" });

    const page = await board.list({ circleId: created.id, userId: member.id, page: 1, pageSize: 20 });

    expect(first.title).to.equal("Strength for Sunday");
    expect(first.authorName).to.equal("Owner");
    expect(first.status).to.equal("open");
    expect(first.answeredAt).to.equal(null);
    expect(first.prayedCount).to.equal(0);
    expect(first.prayedByMe).to.equal(false);
    expect(first.savedByMe).to.equal(false);

    expect(page.total).to.equal(2);
    expect(page.items.map((item) => item.id)).to.deep.equal([second.id, first.id]);
    expect(page.items[0]).to.include({ mine: true, authorName: "Member" });
    expect(page.items[1]).to.include({ mine: false });
  });

  it("persists all 400 graphemes in the request and its activity message", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);
    const title = "👩🏽‍💻e\u0301".repeat(200);
    const input = { circleId: created.id, userId: owner.id };
    const request = await board.create({ ...input, title });
    const query = { ...input, page: 1, pageSize: 20 };
    const requests = await board.list(query);
    const activities = await feed.list(query);
    expect(requests.items[0]).to.include({ id: request.id, title });
    expect(activities.items[0]).to.include({ kind: "prayer_asked", requestId: request.id, message: title });
  });

  it("requires active membership to view or post, even to a public Circle", async () => {
    const owner = await createUser(db(), "Owner");
    const outsider = await createUser(db(), "Visitor");
    const created = await circle(owner.id);

    await rejectWith(
      board.list({ circleId: created.id, userId: outsider.id, page: 1, pageSize: 20 }),
      404,
      "circle_not_found",
    );
    await rejectWith(
      board.create({ circleId: created.id, userId: outsider.id, title: "Should not post" }),
      404,
      "circle_not_found",
    );
  });

  it("hides a private Circle's board from non-members without revealing it exists", async () => {
    const owner = await createUser(db(), "Owner");
    const outsider = await createUser(db(), "Visitor");
    const created = await circle(owner.id, "private");

    await rejectWith(
      board.list({ circleId: created.id, userId: outsider.id, page: 1, pageSize: 20 }),
      404,
      "circle_not_found",
    );
  });

  it("revokes a removed member's access to the board immediately", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    await board.create({ circleId: created.id, userId: owner.id, title: "Still here" });

    await removeMembership(created.id, member.id);

    await rejectWith(
      board.list({ circleId: created.id, userId: member.id, page: 1, pageSize: 20 }),
      404,
      "circle_not_found",
    );
    await rejectWith(
      board.create({ circleId: created.id, userId: member.id, title: "Should fail" }),
      404,
      "circle_not_found",
    );
  });

  it("prevents praying for your own request but lets another active member pray, idempotently", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Pray for me" });

    await rejectWith(
      board.prayFor({ circleId: created.id, userId: owner.id, requestId: request.id }),
      403,
      "circle_prayer_own_request",
    );

    const prayed = await board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id });
    const prayedAgain = await board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id });
    const markCount = await db().circlePrayerMark.count({ where: { requestId: request.id } });

    expect(prayed).to.deep.equal({ prayedCount: 1, prayedByMe: true });
    expect(prayedAgain).to.deep.equal({ prayedCount: 1, prayedByMe: true });
    expect(markCount).to.equal(1);
  });

  it("rejects praying for a request from a different Circle, or one that does not exist", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const first = await circle(owner.id);
    const second = await circle(owner.id);
    await join(first.id, member.id);
    await join(second.id, member.id);
    const request = await board.create({ circleId: first.id, userId: owner.id, title: "First circle only" });

    await rejectWith(
      board.prayFor({ circleId: second.id, userId: member.id, requestId: request.id }),
      404,
      "circle_prayer_request_not_found",
    );
    await rejectWith(
      board.prayFor({ circleId: first.id, userId: member.id, requestId: "00000000-0000-4000-8000-000000000000" }),
      404,
      "circle_prayer_request_not_found",
    );
    await rejectWith(
      board.answer({ circleId: second.id, userId: owner.id, requestId: request.id }),
      404,
      "circle_prayer_request_not_found",
    );
  });

  it("lets the author mark their own request answered, idempotently, and no one else", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    await promoteToAdmin(created.id, member.id);
    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Pray for me" });

    await rejectWith(
      board.answer({ circleId: created.id, userId: member.id, requestId: request.id }),
      403,
      "circle_prayer_not_author",
    );

    const answered = await board.answer({ circleId: created.id, userId: owner.id, requestId: request.id });
    const answeredAgain = await board.answer({ circleId: created.id, userId: owner.id, requestId: request.id });

    expect(answered.status).to.equal("answered");
    expect(answered.answeredAt).to.be.a("string");
    expect(answeredAgain.status).to.equal("answered");
    expect(answeredAgain.answeredAt).to.equal(answered.answeredAt);
  });

  it("creates exactly one prayer_request_answered activity, never a second one on repeat", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Answered request" });
    await board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id });

    await board.answer({ circleId: created.id, userId: owner.id, requestId: request.id });
    await board.answer({ circleId: created.id, userId: owner.id, requestId: request.id });
    const page = await feed.list({ circleId: created.id, userId: owner.id, page: 1, pageSize: 20 });

    const answeredActivities = page.items.filter((item) => item.kind === "prayer_request_answered");
    const prayedActivities = page.items.filter((item) => item.kind === "prayer_answered");
    expect(answeredActivities).to.have.lengthOf(1);
    expect(answeredActivities[0]).to.deep.include({
      circleId: created.id,
      actorId: owner.id,
      actorName: "Owner",
      requestId: request.id,
      message: "Answered request",
    });
    // prayer_answered keeps its original meaning - someone prayed for the request - unaffected
    // by the request's own author later marking it answered.
    expect(prayedActivities).to.have.lengthOf(1);
  });

  it("toggles saving a request on and off, safely under a repeated call", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Save me" });

    const saved = await board.toggleSaved({ circleId: created.id, userId: member.id, requestId: request.id });
    const unsaved = await board.toggleSaved({ circleId: created.id, userId: member.id, requestId: request.id });
    const savedAgain = await board.toggleSaved({ circleId: created.id, userId: member.id, requestId: request.id });

    expect(saved).to.deep.equal({ savedByMe: true });
    expect(unsaved).to.deep.equal({ savedByMe: false });
    expect(savedAgain).to.deep.equal({ savedByMe: true });
    expect(await db().circlePrayerSave.count({ where: { requestId: request.id } })).to.equal(1);
  });

  it("refuses to create, pray, or save in an archived or suspended Circle, but still allows reading", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Before archive" });

    await db().circle.update({ where: { id: created.id }, data: { status: "archived" } });

    const page = await board.list({ circleId: created.id, userId: member.id, page: 1, pageSize: 20 });
    expect(page.items).to.have.lengthOf(1);
    await rejectWith(
      board.create({ circleId: created.id, userId: member.id, title: "After archive" }),
      409,
      "circle_unavailable",
    );
    await rejectWith(
      board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id }),
      409,
      "circle_unavailable",
    );
    await rejectWith(
      board.toggleSaved({ circleId: created.id, userId: member.id, requestId: request.id }),
      409,
      "circle_unavailable",
    );
    await rejectWith(
      board.answer({ circleId: created.id, userId: owner.id, requestId: request.id }),
      409,
      "circle_unavailable",
    );

    await db().circle.update({ where: { id: created.id }, data: { status: "suspended" } });
    await rejectWith(
      board.list({ circleId: created.id, userId: member.id, page: 1, pageSize: 20 }),
      404,
      "circle_not_found",
    );
  });

  it("keeps each Circle's requests isolated from every other Circle", async () => {
    const owner = await createUser(db(), "Owner");
    const first = await circle(owner.id);
    const second = await circle(owner.id);
    await board.create({ circleId: first.id, userId: owner.id, title: "Only in the first Circle" });
    await board.create({ circleId: second.id, userId: owner.id, title: "Only in the second Circle" });

    const firstPage = await board.list({ circleId: first.id, userId: owner.id, page: 1, pageSize: 20 });
    const secondPage = await board.list({ circleId: second.id, userId: owner.id, page: 1, pageSize: 20 });

    expect(firstPage.items.map((item) => item.title)).to.deep.equal(["Only in the first Circle"]);
    expect(secondPage.items.map((item) => item.title)).to.deep.equal(["Only in the second Circle"]);
  });

  it("never touches the global Prayer Wall's requests, participants, or rounds", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);
    const before = await Promise.all([
      db().prayerRequest.count(),
      db().prayerRound.count(),
      db().prayerParticipant.count(),
      db().prayerSave.count(),
    ]);

    const request = await board.create({ circleId: created.id, userId: owner.id, title: "Circle-only request" });
    const member = await createUser(db(), "Member");
    await join(created.id, member.id);
    await board.prayFor({ circleId: created.id, userId: member.id, requestId: request.id });
    await board.toggleSaved({ circleId: created.id, userId: member.id, requestId: request.id });
    await board.answer({ circleId: created.id, userId: owner.id, requestId: request.id });

    const after = await Promise.all([
      db().prayerRequest.count(),
      db().prayerRound.count(),
      db().prayerParticipant.count(),
      db().prayerSave.count(),
    ]);

    expect(after).to.deep.equal(before);
  });
});
