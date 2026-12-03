import { PrismaClient, ReportReason, VoiceOverStatus } from "@prisma/client";
import { expect } from "chai";
import { it } from "mocha";
import { VoiceOverError } from "../src/models/voice-over.model";
import { createModerationService } from "../src/services/moderation.service";
import { createUser, describeDb } from "./helpers/db";

let verse = 0;

/** A voice-over by a new reader with one report per reason in [reasons]. */
async function seed(db: PrismaClient, status: VoiceOverStatus, reasons: ReportReason[], descriptions: (string | null)[] = []) {
  const reader = await createUser(db, "Grace Lim");
  const removed = status === "removed";
  const vo = await db.voiceOver.create({
    data: {
      userId: reader.id,
      version: "en-asv",
      bookId: "psalms",
      chapter: 51,
      verse: ++verse,
      status,
      live: removed ? null : true,
      reportCount: reasons.length,
      audioKey: `${crypto.randomUUID()}.wav`,
      mimeType: "audio/wav",
      sizeBytes: 1000,
      durationMs: 2000,
      flaggedAt: status === "flagged" ? new Date() : null,
    },
  });
  for (const [i, reason] of reasons.entries()) {
    const reporter = await createUser(db);
    await db.voiceOverReport.create({ data: { voiceOverId: vo.id, reporterId: reporter.id, reason, description: descriptions[i] ?? null } });
  }
  return vo;
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof VoiceOverError) return error;
    throw error;
  }
  throw new Error("expected a VoiceOverError");
}

describeDb("Moderation service", ({ db }) => {
  const service = () => createModerationService({ db });

  it("queues flagged and under-review voice-overs, most reported first, with a tally per reason", async () => {
    const few = await seed(db(), "flagged", ["unclear", "unclear", "unclear", "unclear", "unclear", "profanity"]);
    const many = await seed(db(), "under_review", ["profanity", "profanity", "wrong_verse", "wrong_verse", "wrong_verse", "other", "other"], [null, null, null, null, null, "Music over it"]);
    await seed(db(), "active", ["unclear"]);
    await seed(db(), "approved", ["unclear", "unclear", "unclear", "unclear", "unclear", "unclear"]);

    const queue = await service().queue();

    expect(queue.items.map(i => i.id)).to.deep.equal([many.id, few.id]);
    expect(queue.items[0]).to.deep.include({
      status: "under_review",
      reportCount: 7,
      reference: "Psalms 51:" + many.verse,
      reasons: { profanity: 2, wrong_verse: 3, other: 2 },
      notes: ["Music over it"],
      audioUrl: `/v1/voice-overs/${many.id}/audio`,
    });
    expect(queue.items[0].contributor.name).to.equal("Grace Lim");
    expect(queue.stats).to.deep.equal({ awaitingReview: 2, totalReports: 20, removedThisWeek: 0 });
  });

  it("can also list every reported voice-over that is still up", async () => {
    await seed(db(), "flagged", Array(6).fill("unclear"));
    await seed(db(), "active", ["unclear"]);
    await seed(db(), "active", []);
    await seed(db(), "removed", ["profanity"]);

    const queue = await service().queue({ scope: "reported" });

    expect(queue.items.map(i => i.status)).to.deep.equal(["flagged", "active"]);
  });

  it("moves a flagged voice-over under review, then approves it, logging who decided", async () => {
    const admin = await createUser(db(), "Admin");
    const vo = await seed(db(), "flagged", Array(6).fill("unclear"));

    expect(await service().decide({ id: vo.id, actorId: admin.id, action: "review" })).to.deep.equal({ status: "under_review" });
    expect(await service().decide({ id: vo.id, actorId: admin.id, action: "approve", note: "Clear reading" })).to.deep.equal({ status: "approved" });

    const actions = await db().moderationAction.findMany({ where: { voiceOverId: vo.id }, orderBy: { createdAt: "asc" } });
    expect(actions.map(a => [a.action, a.actorId, a.note])).to.deep.equal([
      ["under_review", admin.id, null],
      ["approved", admin.id, "Clear reading"],
    ]);
    expect((await service().queue()).items).to.deep.equal([]);
  });

  it("removes a voice-over: hidden, its verse open again, counted this week", async () => {
    const admin = await createUser(db(), "Admin");
    const vo = await seed(db(), "flagged", Array(6).fill("profanity"));

    expect(await service().decide({ id: vo.id, actorId: admin.id, action: "remove" })).to.deep.equal({ status: "removed" });

    const row = await db().voiceOver.findUniqueOrThrow({ where: { id: vo.id } });
    expect([row.status, row.live]).to.deep.equal(["removed", null]);
    expect(row.removedAt).to.be.instanceOf(Date);
    expect((await service().queue()).stats.removedThisWeek).to.equal(1);
  });

  it("refuses decisions that do not fit the voice-over's state", async () => {
    const admin = await createUser(db(), "Admin");
    const approved = await seed(db(), "approved", []);
    const removed = await seed(db(), "removed", []);

    const review = await rejection(service().decide({ id: approved.id, actorId: admin.id, action: "review" }));
    expect([review.status, review.code]).to.deep.equal([409, "invalid_transition"]);
    for (const action of ["review", "approve", "remove"] as const) {
      const error = await rejection(service().decide({ id: removed.id, actorId: admin.id, action }));
      expect(error.status).to.equal(409);
    }
    const missing = await rejection(service().decide({ id: crypto.randomUUID(), actorId: admin.id, action: "remove" }));
    expect(missing.status).to.equal(404);
  });

  it("shows one voice-over with each report and the decisions so far", async () => {
    const admin = await createUser(db(), "Admin");
    const vo = await seed(db(), "flagged", ["other", "unclear"], ["Background music", null]);
    await service().decide({ id: vo.id, actorId: admin.id, action: "review" });

    const detail = await service().detail(vo.id);

    expect(detail.reports.map(r => [r.reason, r.description])).to.have.deep.members([["other", "Background music"], ["unclear", null]]);
    expect(detail.actions.map(a => a.action)).to.deep.equal(["under_review"]);
    expect(detail.status).to.equal("under_review");
  });
});
