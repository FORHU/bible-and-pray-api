import { expect } from "chai";
import { it } from "mocha";
import { CircleReadingError } from "../src/models/circle-reading.model";
import { createCircleService } from "../src/services/circle.service";
import { createCircleActivityService } from "../src/services/circle-activity.service";
import { createCircleReadingService } from "../src/services/circle-reading.service";
import { createUser, describeDb } from "./helpers/db";

describeDb("Circle shared reading selection service", ({ db }) => {
  const circles = createCircleService({ db });
  const feed = createCircleActivityService({ db });
  const reading = createCircleReadingService({ db });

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

  async function promoteToAdmin(circleId: string, userId: string) {
    await db().circleMembership.update({
      where: { circleId_userId: { circleId, userId } },
      data: { role: "admin" },
    });
  }

  async function removeMembership(circleId: string, userId: string) {
    await db().circleMembership.update({
      where: { circleId_userId: { circleId, userId } },
      data: { status: "removed", leftAt: new Date() },
    });
  }

  async function markRead(userId: string, version: string, bookId: string, chapter: number) {
    await db().chapterRead.create({ data: { userId, version, bookId, chapter } });
  }

  async function rejectWith(operation: Promise<unknown>, status: number, code: string) {
    let caught: unknown;
    try {
      await operation;
    } catch (error) {
      caught = error;
    }
    expect(caught).to.be.instanceOf(Error);
    expect(caught).to.include({ status, code });
  }

  it("has no selection until an owner or admin sets one", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);

    const current = await reading.current({ circleId: created.id, userId: owner.id });

    expect(current).to.equal(null);
  });

  it("lets the owner set a selection and lets any active member read it back", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);

    const set = await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 3 });
    const current = await reading.current({ circleId: created.id, userId: member.id });

    expect(set).to.deep.include({ version: "en-asv", bookId: "john", chapter: 3, readCount: 0 });
    expect(set.setBy).to.deep.equal({ userId: owner.id, displayName: "Owner" });
    expect(current).to.deep.equal(set);
  });

  it("replaces the selection by appending a new row, never updating or deleting the old one", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);

    await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "genesis", chapter: 1 });
    const second = await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "genesis", chapter: 2 });
    const current = await reading.current({ circleId: created.id, userId: owner.id });

    expect(current).to.deep.equal(second);
    expect(await db().circleReadingSelection.count({ where: { circleId: created.id } })).to.equal(2);
  });

  it("lets an admin set the selection too, not only the owner", async () => {
    const owner = await createUser(db(), "Owner");
    const admin = await createUser(db(), "Admin");
    const created = await circle(owner.id);
    await join(created.id, admin.id);
    await promoteToAdmin(created.id, admin.id);

    const set = await reading.set({ circleId: created.id, userId: admin.id, version: "en-asv", bookId: "john", chapter: 1 });

    expect(set.setBy.userId).to.equal(admin.id);
  });

  it("lets an ordinary active member read the selection but not change it", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 1 });

    const current = await reading.current({ circleId: created.id, userId: member.id });

    expect(current).to.not.equal(null);
    await rejectWith(
      reading.set({ circleId: created.id, userId: member.id, version: "en-asv", bookId: "john", chapter: 2 }),
      403,
      "circle_forbidden",
    );
  });

  it("hides the selection, and refuses to set one, for a non-member of a public Circle", async () => {
    const owner = await createUser(db(), "Owner");
    const outsider = await createUser(db(), "Visitor");
    const created = await circle(owner.id);

    await rejectWith(reading.current({ circleId: created.id, userId: outsider.id }), 404, "circle_not_found");
    await rejectWith(
      reading.set({ circleId: created.id, userId: outsider.id, version: "en-asv", bookId: "john", chapter: 1 }),
      404,
      "circle_not_found",
    );
  });

  it("hides a private Circle's selection from non-members without revealing it exists", async () => {
    const owner = await createUser(db(), "Owner");
    const outsider = await createUser(db(), "Visitor");
    const created = await circle(owner.id, "private");

    await rejectWith(reading.current({ circleId: created.id, userId: outsider.id }), 404, "circle_not_found");
  });

  it("revokes a removed member's access immediately, for both reading and setting", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await join(created.id, member.id);
    await promoteToAdmin(created.id, member.id);
    await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 1 });

    await removeMembership(created.id, member.id);

    await rejectWith(reading.current({ circleId: created.id, userId: member.id }), 404, "circle_not_found");
    await rejectWith(
      reading.set({ circleId: created.id, userId: member.id, version: "en-asv", bookId: "john", chapter: 2 }),
      404,
      "circle_not_found",
    );
  });

  it("rejects an unknown translation, an unknown book, and a chapter beyond the book's count", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);

    await rejectWith(
      reading.set({ circleId: created.id, userId: owner.id, version: "not-a-real-version", bookId: "john", chapter: 1 }),
      400,
      "circle_reading_invalid_reference",
    );
    await rejectWith(
      reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "not-a-real-book", chapter: 1 }),
      400,
      "circle_reading_invalid_reference",
    );
    await rejectWith(
      reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 999 }),
      400,
      "circle_reading_invalid_reference",
    );
  });

  it("keeps each Circle's selection isolated from every other Circle", async () => {
    const owner = await createUser(db(), "Owner");
    const first = await circle(owner.id);
    const second = await circle(owner.id);
    await reading.set({ circleId: first.id, userId: owner.id, version: "en-asv", bookId: "genesis", chapter: 1 });
    await reading.set({ circleId: second.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 1 });

    const firstCurrent = await reading.current({ circleId: first.id, userId: owner.id });
    const secondCurrent = await reading.current({ circleId: second.id, userId: owner.id });

    expect(firstCurrent?.bookId).to.equal("genesis");
    expect(secondCurrent?.bookId).to.equal("john");
  });

  it("counts only active members' reads of the exact current chapter, excluding removed members and non-members", async () => {
    const owner = await createUser(db(), "Owner");
    const reader = await createUser(db(), "Reader");
    const removed = await createUser(db(), "Removed");
    const outsider = await createUser(db(), "Outsider");
    const created = await circle(owner.id);
    await join(created.id, reader.id);
    await join(created.id, removed.id);
    await removeMembership(created.id, removed.id);

    await markRead(reader.id, "en-asv", "john", 3);
    await markRead(removed.id, "en-asv", "john", 3);
    await markRead(outsider.id, "en-asv", "john", 3);
    await markRead(reader.id, "en-asv", "john", 4);

    await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 3 });
    const current = await reading.current({ circleId: created.id, userId: owner.id });

    expect(current?.readCount).to.equal(1);
  });

  it("creates exactly one reading_changed activity atomically with the new selection", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);

    await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 3 });
    const page = await feed.list({ circleId: created.id, userId: owner.id, page: 1, pageSize: 20 });

    expect(page.total).to.equal(1);
    expect(page.items[0]).to.deep.include({
      circleId: created.id,
      kind: "reading_changed",
      actorId: owner.id,
      actorName: "Owner",
      requestId: null,
      message: "John 3",
    });
    expect(await db().circleReadingSelection.count({ where: { circleId: created.id } })).to.equal(1);
  });

  it("creates no selection and no activity when validation fails", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);

    let caught: unknown;
    try {
      await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 999 });
    } catch (error) {
      caught = error;
    }

    expect(caught).to.be.instanceOf(CircleReadingError);
    expect(await db().circleReadingSelection.count({ where: { circleId: created.id } })).to.equal(0);
    expect(await db().circleActivity.count({ where: { circleId: created.id } })).to.equal(0);
  });

  it("keeps an archived Circle's selection readable but refuses to change it", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);
    await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 1 });
    await db().circle.update({ where: { id: created.id }, data: { status: "archived" } });

    const current = await reading.current({ circleId: created.id, userId: owner.id });

    expect(current).to.not.equal(null);
    await rejectWith(
      reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 2 }),
      409,
      "circle_unavailable",
    );
  });

  it("hides a suspended Circle's selection entirely, even from its owner", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);
    await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 1 });
    await db().circle.update({ where: { id: created.id }, data: { status: "suspended" } });

    await rejectWith(reading.current({ circleId: created.id, userId: owner.id }), 404, "circle_not_found");
    await rejectWith(
      reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 2 }),
      404,
      "circle_not_found",
    );
  });

  it("leaves the existing Prayer Board, Activity Feed and global Bible reading data untouched", async () => {
    const owner = await createUser(db(), "Owner");
    const created = await circle(owner.id);
    const before = await Promise.all([
      db().chapterRead.count(),
      db().voiceOver.count(),
      db().circlePrayerRequest.count(),
    ]);

    await reading.set({ circleId: created.id, userId: owner.id, version: "en-asv", bookId: "john", chapter: 1 });

    const after = await Promise.all([
      db().chapterRead.count(),
      db().voiceOver.count(),
      db().circlePrayerRequest.count(),
    ]);

    expect(after).to.deep.equal(before);
  });
});
