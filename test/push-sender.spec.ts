import { generateKeyPairSync } from "crypto";
import { expect } from "chai";
import jwt from "jsonwebtoken";
import { describe, it } from "mocha";
import { PushMessage } from "../src/models/notification.model";
import {
  createFcmPushSender,
  parseServiceAccount,
  pushSenderFromEnv,
} from "../src/services/push-sender.service";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const accountJson = {
  type: "service_account",
  project_id: "bible-and-pray-dev",
  client_email: "push@bible-and-pray-dev.iam.gserviceaccount.com",
  private_key: privateKey,
  token_uri: "https://oauth2.googleapis.com/token",
};

const message: PushMessage = {
  title: "Ana prayed for your request",
  body: "Open Bible and Pray to see it.",
  data: { type: "prayer", requestId: "r1" },
  channelId: "prayer_updates",
  tag: "prayer-r1",
};

type Call = { url: string; body: unknown; headers: Record<string, string> };

function fakeFcm(replies: { status: number; data?: unknown }[]) {
  const calls: Call[] = [];
  const post = async (url: string, body: unknown, headers: Record<string, string>): Promise<{ status: number; data: unknown }> => {
    calls.push({ url, body, headers });
    if (url.includes("oauth2")) return { status: 200, data: { access_token: `access-${calls.length}`, expires_in: 3600 } };
    const reply = replies.shift() ?? { status: 200 };
    return { status: reply.status, data: reply.data ?? {} };
  };
  return { calls, post, sends: () => calls.filter((call) => call.url.includes("fcm.googleapis.com")) };
}

const quiet = { error: () => undefined };

describe("Push sender", () => {
  describe("parseServiceAccount", () => {
    it("reads the JSON as downloaded, or base64 of it", () => {
      const raw = JSON.stringify(accountJson);
      const fromJson = parseServiceAccount(raw);
      const fromBase64 = parseServiceAccount(Buffer.from(raw).toString("base64"));
      expect(fromJson).to.deep.equal(fromBase64);
      expect(fromJson.projectId).to.equal("bible-and-pray-dev");
    });

    it("turns escaped newlines in the key back into real ones", () => {
      const escaped = JSON.stringify({ ...accountJson, private_key: privateKey.replace(/\n/g, "\\n") });
      expect(parseServiceAccount(escaped).privateKey.trim()).to.equal(privateKey.trim());
    });

    it("names missing fields without ever repeating the key", () => {
      let caught: Error | undefined;
      try {
        parseServiceAccount(JSON.stringify({ private_key: privateKey }));
      } catch (error) {
        caught = error as Error;
      }
      expect(caught?.message).to.equal("FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email.");
      expect(() => parseServiceAccount("not json")).to.throw(/neither service account JSON nor base64/);
    });

    it("turns push off, with the reason, when the setting is missing or broken", () => {
      expect(pushSenderFromEnv({}).sender.enabled).to.equal(false);
      expect(pushSenderFromEnv({}).problem).to.equal("FIREBASE_SERVICE_ACCOUNT is not set");
      expect(pushSenderFromEnv({ FIREBASE_SERVICE_ACCOUNT: "{}" }).sender.enabled).to.equal(false);
      // A placeholder secret, set before the real key exists, leaves push off without throwing.
      const placeholder = pushSenderFromEnv({ FIREBASE_SERVICE_ACCOUNT: "placeholder-replace-me" });
      expect(placeholder.sender.enabled).to.equal(false);
      expect(placeholder.problem).to.contain("FIREBASE_SERVICE_ACCOUNT");
      expect(pushSenderFromEnv({ FIREBASE_SERVICE_ACCOUNT: JSON.stringify(accountJson) })).to.deep.include({ problem: null });
    });
  });

  describe("FCM", () => {
    it("signs in with the service account and sends to the Android channel", async () => {
      const fcm = fakeFcm([{ status: 200 }]);
      const sender = createFcmPushSender(parseServiceAccount(JSON.stringify(accountJson)), { post: fcm.post, log: quiet });

      expect(await sender.send("phone-token", message)).to.equal("sent");

      const assertion = new URLSearchParams(fcm.calls[0].body as string).get("assertion")!;
      const claims = jwt.verify(assertion, publicKey, { algorithms: ["RS256"] }) as jwt.JwtPayload;
      expect(claims).to.include({
        iss: accountJson.client_email,
        aud: accountJson.token_uri,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
      });
      const [send] = fcm.sends();
      expect(send.url).to.equal("https://fcm.googleapis.com/v1/projects/bible-and-pray-dev/messages:send");
      expect(send.headers.Authorization).to.equal("Bearer access-1");
      expect(send.body).to.deep.equal({
        message: {
          token: "phone-token",
          notification: { title: message.title, body: message.body },
          data: message.data,
          android: { priority: "HIGH", notification: { channel_id: "prayer_updates", tag: "prayer-r1" } },
        },
      });
    });

    it("reuses the access token until shortly before it expires, and drops it on a 401", async () => {
      let clock = 1_000_000;
      const fcm = fakeFcm([{ status: 200 }, { status: 200 }, { status: 401 }, { status: 200 }, { status: 200 }]);
      const sender = createFcmPushSender(parseServiceAccount(JSON.stringify(accountJson)), {
        post: fcm.post,
        now: () => clock,
        log: quiet,
      });
      const signIns = () => fcm.calls.filter((call) => call.url.includes("oauth2")).length;

      await sender.send("a", message);
      await sender.send("b", message);
      expect(signIns()).to.equal(1);
      await sender.send("c", message); // 401
      await sender.send("d", message);
      expect(signIns()).to.equal(2);
      clock += 3600_000;
      await sender.send("e", message);
      expect(signIns()).to.equal(3);
    });

    it("forgets a token only when FCM says it is unregistered or invalid", async () => {
      const fcm = fakeFcm([
        { status: 404, data: { error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } } },
        { status: 400, data: { error: { status: "INVALID_ARGUMENT", message: "The registration token is not a valid FCM registration token" } } },
        { status: 404, data: { error: { status: "NOT_FOUND", message: "Requested entity was not found." } } },
        { status: 400, data: { error: { status: "INVALID_ARGUMENT", message: "Invalid value at 'message.data'" } } },
        { status: 503, data: {} },
      ]);
      const sender = createFcmPushSender(parseServiceAccount(JSON.stringify(accountJson)), { post: fcm.post, log: quiet });

      const results = [];
      for (let i = 0; i < 5; i++) results.push(await sender.send(`t${i}`, message));
      expect(results).to.deep.equal(["invalid_token", "invalid_token", "failed", "failed", "failed"]);
    });

    it("reports a failed sign-in as a failed send", async () => {
      const post = async () => ({ status: 400, data: { error: "invalid_grant" } });
      const sender = createFcmPushSender(parseServiceAccount(JSON.stringify(accountJson)), { post, log: quiet });
      expect(await sender.send("t", message)).to.equal("failed");
    });
  });
});
