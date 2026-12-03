import { expect } from "chai";
import express from "express";
import fs from "fs";
import jwt from "jsonwebtoken";
import os from "os";
import path from "path";
import { describe, it } from "mocha";
import request from "supertest";
import "../src/config";
import { createAuth } from "../src/middleware/auth.middleware";
import { jsonBody } from "../src/middleware/body.middleware";
import { ScriptureError } from "../src/models/bible.model";
import { StoreErrors } from "../src/models/store.model";
import { VoiceOverErrors } from "../src/models/voice-over.model";
import { createAdminRouter } from "../src/routes/admin.route";
import { createPaymentsRouter } from "../src/routes/payments.route";
import { createReadingRouter } from "../src/routes/reading.route";
import { createStoreRouter } from "../src/routes/store.route";
import { createVoiceOverRouter } from "../src/routes/voice-over.route";
import type { ModerationService } from "../src/services/moderation.service";
import { SandboxGateway } from "../src/services/payments/sandbox.gateway";
import type { ReadingService } from "../src/services/reading.service";
import type { StoreService } from "../src/services/store.service";
import type { VoiceOverService } from "../src/services/voice-over.service";
import { wav } from "./helpers/audio";

process.env.ACCESS_TOKEN_SECRET ||= "test-access-secret";

const ALICE = "7d444840-9dc0-11d1-b245-5ffdce74fad2";
const token = (sub = ALICE) => `Bearer ${jwt.sign({ sub }, process.env.ACCESS_TOKEN_SECRET as string)}`;

type Call = { method: string; args: unknown[] };

/** A fake service: every method records its call and answers from [answers] (or throws it). */
function fake<T>(answers: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const service = new Proxy({} as Record<string, unknown>, {
    get: (_, method: string) => async (...args: unknown[]) => {
      calls.push({ method, args });
      const answer = answers[method];
      if (answer instanceof Error) throw answer;
      return typeof answer === "function" ? answer(...args) : answer;
    },
  });
  return { service: service as unknown as T, calls };
}

function app(options: {
  voiceOvers?: VoiceOverService;
  moderation?: ModerationService;
  store?: StoreService;
  reading?: ReadingService;
  roles?: Record<string, ("admin" | "moderator")[]>;
  sandbox?: SandboxGateway | null;
  maxBytes?: number;
}) {
  const auth = createAuth({ rolesFor: async id => options.roles?.[id] ?? [] });
  const a = express();
  a.use(jsonBody);
  const voiceOvers = options.voiceOvers ?? fake<VoiceOverService>().service;
  const store = options.store ?? fake<StoreService>().service;
  a.use("/api/v1", createVoiceOverRouter({ service: voiceOvers, auth, maxBytes: options.maxBytes ?? 1024 * 1024 }));
  a.use("/api/v1", createReadingRouter({ service: options.reading ?? fake<ReadingService>().service, auth }));
  a.use("/api/v1/admin", createAdminRouter({ moderation: options.moderation ?? fake<ModerationService>().service, store, auth }));
  a.use("/api/v1/store", createStoreRouter({ store, auth }));
  a.use("/api/v1/payments", createPaymentsRouter({ store, auth, sandbox: () => options.sandbox ?? null }));
  return a;
}

const uploadPath = "/api/v1/bible/en-asv/books/genesis/chapters/1/verses/3/voice-over";

describe("Voice-over routes", () => {
  it("needs a signed-in user to upload; the service-to-service header is not a user", async () => {
    const { service, calls } = fake<VoiceOverService>();
    await request(app({ voiceOvers: service })).post(uploadPath).set("content-type", "audio/wav").send(wav(1000)).expect(401);
    await request(app({ voiceOvers: service }))
      .post(uploadPath)
      .set("scoped-auth", String(process.env.SECRET_KEY))
      .set("content-type", "audio/wav")
      .send(wav(1000))
      .expect(401);
    expect(calls).to.deep.equal([]);
  });

  it("passes the raw recording and the token's user, whatever the request claims", async () => {
    const { service, calls } = fake<VoiceOverService>({ submit: { id: "vo1" } });
    const audio = wav(1500);

    const res = await request(app({ voiceOvers: service }))
      .post(`${uploadPath}?userId=someone-else`)
      .set("authorization", token())
      .set("content-type", "audio/wav")
      .send(audio)
      .expect(201);

    expect(res.body).to.deep.equal({ message: { id: "vo1" } });
    const input = calls[0].args[0] as { userId: string; version: string; book: string; chapter: number; verse: number; audio: Buffer };
    expect([input.userId, input.version, input.book, input.chapter, input.verse]).to.deep.equal([ALICE, "en-asv", "genesis", 1, 3]);
    expect(Buffer.compare(input.audio, audio)).to.equal(0);
  });

  it("asks for audio when the upload is not a recording", async () => {
    const { service, calls } = fake<VoiceOverService>();
    const res = await request(app({ voiceOvers: service })).post(uploadPath).set("authorization", token()).send({ audio: "x" }).expect(400);
    expect(res.body.code).to.equal("invalid_audio");
    expect(calls).to.deep.equal([]);
  });

  it("answers an oversized upload with JSON 413", async () => {
    const res = await request(app({ maxBytes: 1000 }))
      .post(uploadPath)
      .set("authorization", token())
      .set("content-type", "audio/wav")
      .send(wav(2000))
      .expect(413);
    expect(res.body).to.deep.equal({ message: "The recording file is too large.", code: "audio_too_large" });
  });

  it("reports a broken rule with its status, message and code", async () => {
    const { service } = fake<VoiceOverService>({ submit: VoiceOverErrors.bookLimit() });
    const res = await request(app({ voiceOvers: service }))
      .post(uploadPath)
      .set("authorization", token())
      .set("content-type", "audio/wav")
      .send(wav(1000))
      .expect(409);
    expect(res.body).to.deep.equal({ message: "You have already contributed a voice-over for this book.", code: "book_limit" });
  });

  it("refuses positions that are not positive whole numbers before calling the service", async () => {
    const { service, calls } = fake<VoiceOverService>();
    await request(app({ voiceOvers: service }))
      .post("/api/v1/bible/en-asv/books/genesis/chapters/0/verses/1/voice-over")
      .set("authorization", token())
      .set("content-type", "audio/wav")
      .send(wav(1000))
      .expect(400);
    expect(calls).to.deep.equal([]);
  });

  it("lists a chapter's voice-overs for anyone, and marks them for a signed-in viewer", async () => {
    const { service, calls } = fake<VoiceOverService>({ listChapter: [] });
    const list = "/api/v1/bible/en-asv/books/genesis/chapters/1/voice-overs";
    await request(app({ voiceOvers: service })).get(list).expect(200, { message: [] });
    await request(app({ voiceOvers: service })).get(list).set("authorization", token()).expect(200);
    await request(app({ voiceOvers: service })).get(list).set("authorization", "Bearer not-a-token").expect(401);
    expect(calls.map(c => (c.args[0] as { viewerId?: string }).viewerId)).to.deep.equal([undefined, ALICE]);
  });

  it("accepts the five report reasons only, from the token's user", async () => {
    const { service, calls } = fake<VoiceOverService>({ report: { reportCount: 1, status: "active" } });
    const reports = "/api/v1/voice-overs/6f2a3c1e-0a6b-4d3a-9e0d-1c2b3a4d5e6f/reports";
    await request(app({ voiceOvers: service })).post(reports).set("authorization", token()).send({ reason: "accent" }).expect(400);
    await request(app({ voiceOvers: service })).post("/api/v1/voice-overs/not-a-uuid/reports").set("authorization", token()).send({ reason: "other" }).expect(400);
    await request(app({ voiceOvers: service }))
      .post(reports)
      .set("authorization", token())
      .send({ reason: "other", description: "Music plays over the reading", reporterId: "someone-else" })
      .expect(201, { message: { reportCount: 1, status: "active" } });
    expect(calls[0].args[0]).to.deep.equal({
      voiceOverId: "6f2a3c1e-0a6b-4d3a-9e0d-1c2b3a4d5e6f",
      reporterId: ALICE,
      reason: "other",
      description: "Music plays over the reading",
    });
  });

  it("streams a voice-over's audio with range support, loadable from the app's origin", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audio-route-"));
    const file = path.join(dir, "a.wav");
    fs.writeFileSync(file, wav(500));
    const { service } = fake<VoiceOverService>({ audio: { path: file, mimeType: "audio/wav" } });
    const audio = "/api/v1/voice-overs/6f2a3c1e-0a6b-4d3a-9e0d-1c2b3a4d5e6f/audio";

    const full = await request(app({ voiceOvers: service })).get(audio).expect(200);
    expect(full.headers["content-type"]).to.equal("audio/wav");
    expect(full.headers["cross-origin-resource-policy"]).to.equal("cross-origin");
    const part = await request(app({ voiceOvers: service })).get(audio).set("range", "bytes=0-9").expect(206);
    expect(part.headers["content-length"]).to.equal("10");

    const { service: gone } = fake<VoiceOverService>({ audio: null });
    await request(app({ voiceOvers: gone })).get(audio).expect(404);
  });
});

describe("Reading routes", () => {
  const readPath = "/api/v1/bible/en-asv/books/genesis/chapters/3/read";

  it("are for signed-in readers only", async () => {
    const { service, calls } = fake<ReadingService>();
    await request(app({ reading: service })).get("/api/v1/bible/en-asv/reading").expect(401);
    await request(app({ reading: service })).put(readPath).expect(401);
    await request(app({ reading: service })).delete(readPath).set("scoped-auth", String(process.env.SECRET_KEY)).expect(401);
    expect(calls).to.deep.equal([]);
  });

  it("answers your progress in a translation", async () => {
    const progress = { version: "en-asv", books: [{ id: "genesis", chapters: [1, 2] }] };
    const { service, calls } = fake<ReadingService>({ progress });

    const res = await request(app({ reading: service })).get("/api/v1/bible/en-asv/reading").set("authorization", token()).expect(200);

    expect(res.body).to.deep.equal({ message: progress });
    expect(res.headers["cache-control"]).to.equal("no-cache");
    expect(calls).to.deep.equal([{ method: "progress", args: [ALICE, "en-asv"] }]);
  });

  it("marks and unmarks a chapter for the token's user, whatever the request claims", async () => {
    const { service, calls } = fake<ReadingService>({ mark: { id: "genesis", chapters: [3] }, unmark: { id: "genesis", chapters: [] } });

    const marked = await request(app({ reading: service })).put(readPath).set("authorization", token()).send({ userId: "someone-else" }).expect(200);
    const unmarked = await request(app({ reading: service })).delete(readPath).set("authorization", token()).expect(200);

    expect(marked.body).to.deep.equal({ message: { id: "genesis", chapters: [3] } });
    expect(unmarked.body).to.deep.equal({ message: { id: "genesis", chapters: [] } });
    expect(calls).to.deep.equal([
      { method: "mark", args: [ALICE, { version: "en-asv", book: "genesis", chapter: 3 }] },
      { method: "unmark", args: [ALICE, { version: "en-asv", book: "genesis", chapter: 3 }] },
    ]);
  });

  it("refuses chapters that are not positive whole numbers, and passes on a missing chapter", async () => {
    const { service, calls } = fake<ReadingService>({ mark: new ScriptureError(404, "Book or chapter not found.") });

    await request(app({ reading: service })).put("/api/v1/bible/en-asv/books/genesis/chapters/0/read").set("authorization", token()).expect(400);
    await request(app({ reading: service })).put("/api/v1/bible/en-asv/books/genesis/chapters/x/read").set("authorization", token()).expect(400);
    expect(calls).to.deep.equal([]);

    const res = await request(app({ reading: service })).put("/api/v1/bible/en-asv/books/genesis/chapters/51/read").set("authorization", token()).expect(404);
    expect(res.body).to.deep.equal({ message: "Book or chapter not found." });
  });
});

describe("Admin routes", () => {
  const queue = "/api/v1/admin/voice-overs";
  const decision = "/api/v1/admin/voice-overs/6f2a3c1e-0a6b-4d3a-9e0d-1c2b3a4d5e6f/decision";

  it("are for moderators and admins only", async () => {
    const { service, calls } = fake<ModerationService>({ queue: { stats: {}, items: [] } });
    await request(app({ moderation: service })).get(queue).expect(401);
    await request(app({ moderation: service })).get(queue).set("authorization", token()).expect(403);
    await request(app({ moderation: service, roles: { [ALICE]: ["moderator"] } })).get(queue).set("authorization", token()).expect(200);
    expect(calls).to.have.length(1);
  });

  it("records a decision under the moderator's own id", async () => {
    const { service, calls } = fake<ModerationService>({ decide: { status: "removed" } });
    const a = app({ moderation: service, roles: { [ALICE]: ["admin"] } });
    await request(a).post(decision).set("authorization", token()).send({ action: "delete" }).expect(400);
    await request(a).post(decision).set("authorization", token()).send({ action: "remove", note: "Profanity", actorId: "x" }).expect(200, { message: { status: "removed" } });
    expect(calls[0].args[0]).to.deep.equal({ id: "6f2a3c1e-0a6b-4d3a-9e0d-1c2b3a4d5e6f", actorId: ALICE, action: "remove", note: "Profanity" });
  });

  it("lets only admins set prices", async () => {
    const { service, calls } = fake<StoreService>({ setPrice: { bookId: "genesis" } });
    const price = "/api/v1/admin/store/books/genesis/price";
    const body = { amountCents: 199, currency: "USD", active: true };
    await request(app({ store: service, roles: { [ALICE]: ["moderator"] } })).put(price).set("authorization", token()).send(body).expect(403);
    await request(app({ store: service, roles: { [ALICE]: ["admin"] } })).put(price).set("authorization", token()).send({ ...body, amountCents: -1 }).expect(400);
    await request(app({ store: service, roles: { [ALICE]: ["admin"] } })).put(price).set("authorization", token()).send(body).expect(200);
    expect(calls).to.deep.equal([{ method: "setPrice", args: ["genesis", body] }]);
  });
});

describe("Store routes", () => {
  it("buys for the signed-in user only", async () => {
    const { service, calls } = fake<StoreService>({ purchase: { purchase: { id: "p1" }, checkout: { provider: "sandbox", paymentId: "sbx_1" } } });
    await request(app({ store: service })).post("/api/v1/store/books/genesis/purchases").expect(401);
    const res = await request(app({ store: service })).post("/api/v1/store/books/genesis/purchases").set("authorization", token()).send({ userId: "x", amountCents: 1 }).expect(201);
    expect(res.body.message.checkout.paymentId).to.equal("sbx_1");
    expect(calls[0].args).to.deep.equal([ALICE, "genesis"]);
  });

  it("explains why a purchase is refused", async () => {
    const { service } = fake<StoreService>({ purchase: StoreErrors.alreadyOwned() });
    const res = await request(app({ store: service })).post("/api/v1/store/books/john/purchases").set("authorization", token()).expect(409);
    expect(res.body.message).to.equal("You already own this book. You can download it again without purchasing it.");
  });

  it("downloads in the requested translation, English ASV by default", async () => {
    const { service, calls } = fake<StoreService>({ download: { book: { id: "ruth" } } });
    const a = app({ store: service });
    const res = await request(a).get("/api/v1/store/books/ruth/download").set("authorization", token()).expect(200);
    expect(res.headers["cache-control"]).to.equal("private, no-store");
    await request(a).get("/api/v1/store/books/ruth/download?version=de-tkw").set("authorization", token()).expect(200);
    expect(calls.map(c => c.args)).to.deep.equal([[ALICE, "ruth", "en-asv"], [ALICE, "ruth", "de-tkw"]]);
  });

  it("confirms with the provider using an optional store receipt", async () => {
    const { service, calls } = fake<StoreService>({ confirm: { status: "completed" } });
    await request(app({ store: service }))
      .post("/api/v1/store/purchases/6f2a3c1e-0a6b-4d3a-9e0d-1c2b3a4d5e6f/confirm")
      .set("authorization", token())
      .send({ proof: "receipt-data" })
      .expect(200, { message: { status: "completed" } });
    expect(calls[0].args).to.deep.equal([ALICE, "6f2a3c1e-0a6b-4d3a-9e0d-1c2b3a4d5e6f", "receipt-data"]);
  });
});

describe("Payment routes", () => {
  it("hands the webhook's exact bytes and headers to the store", async () => {
    const { service, calls } = fake<StoreService>({ handleWebhook: { processed: true } });
    const body = JSON.stringify({ id: "evt_1", paymentId: "sbx_1", status: "succeeded" });
    await request(app({ store: service }))
      .post("/api/v1/payments/webhooks/sandbox")
      .set("content-type", "application/json")
      .set("x-sandbox-signature", "abc")
      .send(body)
      .expect(200, { message: { processed: true } });
    const [provider, raw, headers] = calls[0].args as [string, Buffer, Record<string, string>];
    expect(provider).to.equal("sandbox");
    expect(raw.toString()).to.equal(body);
    expect(headers["x-sandbox-signature"]).to.equal("abc");
  });

  it("offers the sandbox pay step only when the sandbox is the provider, for your own payment", async () => {
    const pay = "/api/v1/payments/sandbox/payments/sbx_1/succeeded";
    await request(app({})).post(pay).set("authorization", token()).expect(404);

    const sandbox = new SandboxGateway("s");
    sandbox.register("sbx_1");
    const { service: notMine } = fake<StoreService>({ ownsPayment: false });
    await request(app({ store: notMine, sandbox })).post(pay).set("authorization", token()).expect(404);
    expect(sandbox.status("sbx_1")).to.equal("pending");

    const { service, calls } = fake<StoreService>({ ownsPayment: true, handleWebhook: { processed: true } });
    await request(app({ store: service, sandbox })).post(pay).set("authorization", token()).expect(200, { message: { status: "succeeded" } });
    expect(sandbox.status("sbx_1")).to.equal("succeeded");
    expect(calls.map(c => c.method)).to.deep.equal(["ownsPayment", "handleWebhook"]);
    await request(app({ store: service, sandbox })).post("/api/v1/payments/sandbox/payments/sbx_1/stolen").set("authorization", token()).expect(400);
  });
});
