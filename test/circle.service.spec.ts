import { expect } from "chai";
import { beforeEach, it } from "mocha";
import { CircleError } from "../src/models/circle.model";
import { createCircleService } from "../src/services/circle.service";
import {
  createUser,
  describeDb,
} from "./helpers/db";

describeDb("Circle service", ({ db }) => {
  let clock: Date;
  let codeNumber: number;
  const service = () =>
    createCircleService({
      db,
      now: () => clock,
      newCode: () => `TEST${String(++codeNumber).padStart(39, "A")}`,
    });

  beforeEach(() => {
    clock = new Date("2026-12-07T10:00:00.000Z");
    codeNumber = 0;
  });

  async function circle(
    ownerId: string,
    visibility: "public" | "private" = "public",
    name = "Davao Bible Study",
  ) {
    return service().create({
      ownerId,
      name,
      visibility,
      description: "A place to read together.",
      language: "English",
      country: "Philippines",
    });
  }

  async function rejectWith(
    operation: Promise<unknown>,
    status: number,
    code: string,
  ) {
    let caught: unknown;
    try {
      await operation;
    } catch (error) {
      caught = error;
    }
    expect(caught).to.be.instanceOf(CircleError);
    expect(caught).to.include({ status, code });
  }

  it("creates a Circle and its owner membership atomically", async () => {
    const owner = await createUser(db(), "Circle owner");

    const created = await circle(owner.id, "private");
    const persisted = await db().circle.findUniqueOrThrow({
      where: { id: created.id },
      include: { memberships: true },
    });

    expect(created).to.include({
      name: "Davao Bible Study",
      visibility: "private",
      role: "owner",
      joined: true,
    });
    expect(persisted.ownerId).to.equal(owner.id);
    expect(persisted.memberships).to.have.lengthOf(1);
    expect(persisted.memberships[0]).to.include({
      userId: owner.id,
      role: "owner",
      status: "active",
    });
  });

  it("rolls back Circle creation when the owner relationship is invalid", async () => {
    const before = await db().circle.count();

    let caught: unknown;
    try {
      await circle("80000000-0000-4000-8000-000000000008");
    } catch (error) {
      caught = error;
    }

    expect(caught).to.exist;
    expect(await db().circle.count()).to.equal(before);
  });

  it("discovers only active public Circles and paginates a caller's memberships", async () => {
    const owner = await createUser(db(), "Owner");
    const visitor = await createUser(db(), "Visitor");
    const publicCircle = await circle(owner.id, "public", "Open study");
    const privateCircle = await circle(owner.id, "private", "Hidden family");
    const archivedCircle = await circle(owner.id, "public", "Old group");
    const suspendedCircle = await circle(owner.id, "public", "Paused group");
    await db().circle.update({
      where: { id: archivedCircle.id },
      data: { status: "archived" },
    });
    await db().circle.update({
      where: { id: suspendedCircle.id },
      data: { status: "suspended" },
    });

    const page = await service().discover({
      userId: visitor.id,
      q: "study",
      page: 1,
      pageSize: 50,
    });
    const mine = await service().list({
      userId: owner.id,
      page: 1,
      pageSize: 2,
    });

    expect(page.items.map((item) => item.id)).to.deep.equal([publicCircle.id]);
    expect(page.items.map((item) => item.name)).to.not.include(privateCircle.name);
    expect(page.items.some((item) => item.id === archivedCircle.id)).to.equal(false);
    expect(page.items.some((item) => item.id === suspendedCircle.id)).to.equal(false);
    expect(mine).to.include({ total: 3, page: 1, pageSize: 2 });
    expect(mine.items.map((item) => item.name)).to.not.include("Paused group");
    expect(mine.items.every((item) => !("memberCount" in item))).to.equal(true);
  });

  it("joins public Circles immediately, treats duplicate joins idempotently, and reactivates leavers as members", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Reader");
    const created = await circle(owner.id);

    const first = await service().joinPublic(created.id, member.id);
    const duplicate = await service().joinPublic(created.id, member.id);
    await service().leave(created.id, member.id);
    const left = await db().circleMembership.findUniqueOrThrow({
      where: { circleId_userId: { circleId: created.id, userId: member.id } },
    });
    await db().circleMembership.update({
      where: { id: left.id },
      data: { role: "admin" },
    });
    const rejoined = await service().joinPublic(created.id, member.id);
    const persisted = await db().circleMembership.findUniqueOrThrow({
      where: { id: left.id },
    });

    expect(first.joined).to.equal(true);
    expect(duplicate.joined).to.equal(false);
    expect(await db().circleMembership.count({ where: { circleId: created.id } })).to.equal(2);
    expect(left.status).to.equal("left");
    expect(rejoined.joined).to.equal(true);
    expect(persisted).to.include({ status: "active", role: "member", leftAt: null });
  });

  it("does not permit a removed member to rejoin or a private Circle to be joined publicly", async () => {
    const owner = await createUser(db(), "Owner");
    const formerMember = await createUser(db(), "Former member");
    const privateCircle = await circle(owner.id, "private");
    const publicCircle = await circle(owner.id);
    const member = await service().joinPublic(publicCircle.id, formerMember.id);
    await db().circleMembership.update({
      where: {
        circleId_userId: {
          circleId: publicCircle.id,
          userId: formerMember.id,
        },
      },
      data: { status: "removed", leftAt: clock },
    });

    await rejectWith(
      service().joinPublic(privateCircle.id, formerMember.id),
      404,
      "circle_not_found",
    );
    await rejectWith(
      service().joinPublic(publicCircle.id, formerMember.id),
      409,
      "membership_removed",
    );
    expect(member.joined).to.equal(true);
  });

  it("hides private details from non-members and keeps archived Circles read-only for members", async () => {
    const owner = await createUser(db(), "Owner");
    const outsider = await createUser(db(), "Visitor");
    const privateCircle = await circle(owner.id, "private");
    const publicCircle = await circle(owner.id);
    await service().joinPublic(publicCircle.id, outsider.id);
    await db().circle.update({
      where: { id: publicCircle.id },
      data: { status: "archived" },
    });

    await rejectWith(
      service().detail(privateCircle.id, outsider.id),
      404,
      "circle_not_found",
    );
    expect((await service().detail(publicCircle.id, outsider.id)).status).to.equal("archived");
    await rejectWith(
      service().update({
        circleId: publicCircle.id,
        userId: outsider.id,
        name: "Changed after archive",
      }),
      409,
      "circle_unavailable",
    );

    await db().circle.update({
      where: { id: publicCircle.id },
      data: { status: "suspended" },
    });
    await rejectWith(
      service().detail(publicCircle.id, outsider.id),
      404,
      "circle_not_found",
    );
  });

  it("lets only owners and admins update metadata or create and revoke private invitations", async () => {
    const owner = await createUser(db(), "Owner");
    const admin = await createUser(db(), "Admin");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id, "private");
    await service().redeemInvite({
      userId: admin.id,
      code: (await service().createInvite({
        circleId: created.id,
        userId: owner.id,
        type: "reusable",
      })).code,
    });
    await db().circleMembership.update({
      where: { circleId_userId: { circleId: created.id, userId: admin.id } },
      data: { role: "admin" },
    });
    const memberJoin = await service().redeemInvite({
      userId: member.id,
      code: (await service().createInvite({
        circleId: created.id,
        userId: owner.id,
        type: "reusable",
      })).code,
    });

    const invite = await service().createInvite({
      circleId: created.id,
      userId: admin.id,
      type: "reusable",
      rotate: true,
    });
    await rejectWith(
      service().revokeInvite({
        circleId: created.id,
        inviteId: invite.id,
        userId: member.id,
      }),
      403,
      "circle_forbidden",
    );
    const revoked = await service().revokeInvite({
      circleId: created.id,
      inviteId: invite.id,
      userId: admin.id,
    });
    await rejectWith(
      service().createInvite({
        circleId: created.id,
        userId: member.id,
        type: "reusable",
      }),
      403,
      "circle_forbidden",
    );
    const updated = await service().update({
      circleId: created.id,
      userId: admin.id,
      name: "Admin updated name",
      visibility: "public",
    });
    expect(invite.code).to.have.lengthOf(43);
    expect(JSON.stringify(invite)).to.not.contain("codeHash");
    expect(revoked).to.deep.equal({ revoked: true });
    expect(updated).to.include({ name: "Admin updated name", visibility: "public", role: "admin" });
    expect(memberJoin.joined).to.equal(true);

    await rejectWith(
      service().update({
        circleId: created.id,
        userId: member.id,
        name: "Unauthorized",
      }),
      403,
      "circle_forbidden",
    );
  });

  it("keeps private Circle members and owner roles out of member input and profile responses", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member name");
    const ownerJoinedAt = clock;
    const created = await circle(owner.id, "private");
    // Advance the clock so the owner's membership is unambiguously earlier than the invited
    // member's, rather than relying on the id tie-break in listMembers' ordering.
    clock = new Date(clock.getTime() + 1000);
    const invite = await service().createInvite({
      circleId: created.id,
      userId: owner.id,
      type: "reusable",
    });
    await service().redeemInvite({ userId: member.id, code: invite.code });

    const page = await service().members({
      circleId: created.id,
      userId: member.id,
      page: 1,
      pageSize: 1,
    });

    expect(page).to.include({ page: 1, pageSize: 1, hasMore: true });
    expect(page.items[0]).to.include({
      userId: owner.id,
      displayName: "Owner",
      role: "owner",
    });
    expect(page.items[0]).to.not.have.property("email");
    expect(page).to.not.have.property("total");

    const ownerMembership = await db().circleMembership.findUniqueOrThrow({
      where: { circleId_userId: { circleId: created.id, userId: owner.id } },
    });
    expect(ownerMembership.joinedAt).to.deep.equal(ownerJoinedAt);
  });

  it("rejects owner leave while preserving a member's leave record", async () => {
    const owner = await createUser(db(), "Owner");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id);
    await service().joinPublic(created.id, member.id);

    await rejectWith(
      service().leave(created.id, owner.id),
      409,
      "owner_transfer_required",
    );
    expect(await service().leave(created.id, member.id)).to.deep.equal({ left: true });
    const persisted = await db().circleMembership.findUniqueOrThrow({
      where: { circleId_userId: { circleId: created.id, userId: member.id } },
    });
    expect(persisted).to.include({ status: "left" });
    expect(persisted.leftAt).to.be.instanceOf(Date);
  });

  it("supports reusable invitations, expiry, revocation, use limits, and private-only redemption", async () => {
    const owner = await createUser(db(), "Owner");
    const first = await createUser(db(), "First");
    const second = await createUser(db(), "Second");
    const third = await createUser(db(), "Third");
    const privateCircle = await circle(owner.id, "private");
    const publicCircle = await circle(owner.id, "public");

    const reusable = await service().createInvite({
      circleId: privateCircle.id,
      userId: owner.id,
      type: "reusable",
      maxUses: 2,
    });
    expect((await service().redeemInvite({ userId: first.id, code: reusable.code })).joined).to.equal(true);
    expect((await service().redeemInvite({ userId: second.id, code: reusable.code })).joined).to.equal(true);
    await rejectWith(
      service().redeemInvite({ userId: third.id, code: reusable.code }),
      404,
      "invite_invalid",
    );

    const expired = await service().createInvite({
      circleId: privateCircle.id,
      userId: owner.id,
      type: "reusable",
      expiresAt: new Date("2026-12-08T10:00:00.000Z"),
    });
    clock = new Date("2026-12-08T10:00:00.000Z");
    await rejectWith(
      service().redeemInvite({ userId: third.id, code: expired.code }),
      404,
      "invite_invalid",
    );
    clock = new Date("2026-12-07T10:00:00.000Z");

    const revoked = await service().createInvite({
      circleId: privateCircle.id,
      userId: owner.id,
      type: "reusable",
    });
    await service().revokeInvite({
      circleId: privateCircle.id,
      inviteId: revoked.id,
      userId: owner.id,
    });
    await rejectWith(
      service().redeemInvite({ userId: third.id, code: revoked.code }),
      404,
      "invite_invalid",
    );
    await rejectWith(
      service().createInvite({
        circleId: publicCircle.id,
        userId: owner.id,
        type: "reusable",
      }),
      409,
      "circle_unavailable",
    );
    await rejectWith(
      service().redeemInvite({ userId: third.id, code: "invalid" }),
      404,
      "invite_invalid",
    );

    const persisted = await db().circleInvite.findUniqueOrThrow({
      where: { id: reusable.id },
    });
    expect(persisted.codeHash).to.not.equal(reusable.code);
    expect(persisted.useCount).to.equal(2);
    expect(persisted).to.not.have.property("code");
  });

  it("atomically limits single-use redemption under concurrent requests", async () => {
    const owner = await createUser(db(), "Owner");
    const first = await createUser(db(), "First");
    const second = await createUser(db(), "Second");
    const third = await createUser(db(), "Third");
    const created = await circle(owner.id, "private");
    const invite = await service().createInvite({
      circleId: created.id,
      userId: owner.id,
      type: "single_use",
    });

    const attempts = await Promise.allSettled([
      service().redeemInvite({ userId: first.id, code: invite.code }),
      service().redeemInvite({ userId: second.id, code: invite.code }),
    ]);
    const succeeded = attempts.filter(
      (result) => result.status === "fulfilled",
    );
    const failed = attempts.filter(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected",
    );
    const persisted = await db().circleInvite.findUniqueOrThrow({
      where: { id: invite.id },
    });

    expect(succeeded).to.have.lengthOf(1);
    expect(failed).to.have.lengthOf(1);
    expect(failed[0].reason).to.include({ status: 404, code: "invite_invalid" });
    expect(persisted.useCount).to.equal(1);
    await rejectWith(
      service().redeemInvite({ userId: third.id, code: invite.code }),
      404,
      "invite_invalid",
    );
    expect(
      await db().circleMembership.count({
        where: { circleId: created.id, status: "active" },
      }),
    ).to.equal(2);
  });

  it("lets only owners and admins remove members, and never the owner", async () => {
    const owner = await createUser(db(), "Owner");
    const admin = await createUser(db(), "Admin");
    const member = await createUser(db(), "Member");
    const created = await circle(owner.id, "private");
    await service().redeemInvite({
      userId: admin.id,
      code: (await service().createInvite({
        circleId: created.id,
        userId: owner.id,
        type: "reusable",
      })).code,
    });
    await db().circleMembership.update({
      where: { circleId_userId: { circleId: created.id, userId: admin.id } },
      data: { role: "admin" },
    });
    await service().redeemInvite({
      userId: member.id,
      code: (await service().createInvite({
        circleId: created.id,
        userId: owner.id,
        type: "reusable",
      })).code,
    });

    await rejectWith(
      service().removeMember({
        circleId: created.id,
        userId: member.id,
        targetUserId: admin.id,
      }),
      403,
      "circle_forbidden",
    );
    await rejectWith(
      service().removeMember({
        circleId: created.id,
        userId: admin.id,
        targetUserId: owner.id,
      }),
      403,
      "owner_cannot_be_removed",
    );
    await rejectWith(
      service().removeMember({
        circleId: created.id,
        userId: owner.id,
        targetUserId: owner.id,
      }),
      403,
      "owner_cannot_be_removed",
    );

    const removedByAdmin = await service().removeMember({
      circleId: created.id,
      userId: admin.id,
      targetUserId: member.id,
    });
    const removedMembership = await db().circleMembership.findUniqueOrThrow({
      where: { circleId_userId: { circleId: created.id, userId: member.id } },
    });

    expect(removedByAdmin).to.deep.equal({ removed: true });
    expect(removedMembership).to.include({ status: "removed" });
    expect(removedMembership.leftAt).to.deep.equal(clock);

    // Already removed: not an active membership, so this reports not-found rather than
    // silently succeeding a second time.
    await rejectWith(
      service().removeMember({
        circleId: created.id,
        userId: owner.id,
        targetUserId: member.id,
      }),
      404,
      "circle_not_found",
    );

    const removedByOwner = await service().removeMember({
      circleId: created.id,
      userId: owner.id,
      targetUserId: admin.id,
    });
    expect(removedByOwner).to.deep.equal({ removed: true });
  });

  it("revokes a removed member's access immediately and blocks every path back in", async () => {
    const owner = await createUser(db(), "Owner");
    const removedFromPublic = await createUser(db(), "Removed from public");
    const removedFromPrivate = await createUser(db(), "Removed from private");
    const publicCircle = await circle(owner.id, "public");
    const privateCircle = await circle(owner.id, "private");
    await service().joinPublic(publicCircle.id, removedFromPublic.id);
    await service().redeemInvite({
      userId: removedFromPrivate.id,
      code: (await service().createInvite({
        circleId: privateCircle.id,
        userId: owner.id,
        type: "reusable",
      })).code,
    });

    await service().removeMember({
      circleId: privateCircle.id,
      userId: owner.id,
      targetUserId: removedFromPrivate.id,
    });
    await service().removeMember({
      circleId: publicCircle.id,
      userId: owner.id,
      targetUserId: removedFromPublic.id,
    });

    await rejectWith(
      service().detail(privateCircle.id, removedFromPrivate.id),
      404,
      "circle_not_found",
    );
    await rejectWith(
      service().members({
        circleId: privateCircle.id,
        userId: removedFromPrivate.id,
        page: 1,
        pageSize: 20,
      }),
      404,
      "circle_not_found",
    );
    await rejectWith(
      service().joinPublic(publicCircle.id, removedFromPublic.id),
      409,
      "membership_removed",
    );
    const invite = await service().createInvite({
      circleId: privateCircle.id,
      userId: owner.id,
      type: "reusable",
    });
    await rejectWith(
      service().redeemInvite({ userId: removedFromPrivate.id, code: invite.code }),
      404,
      "invite_invalid",
    );
  });
});
