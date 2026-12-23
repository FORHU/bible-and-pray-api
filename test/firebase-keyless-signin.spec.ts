import { createHash, createHmac } from "crypto";
import { expect } from "chai";
import { describe, it } from "mocha";
import { PushMessage } from "../src/models/notification.model";
import {
  awsCallerArn,
  googleSubjectToken,
  keylessConfigFromEnv,
  normaliseAudience,
  signCallerIdentityRequest,
} from "../src/services/firebase-keyless-signin";
import { createKeylessPushSender, pushSenderFromEnv } from "../src/services/push-sender.service";
import { validateEnvironment } from "../src/utils/environment";

// Made-up credentials in AWS's documented example shape; they open nothing.
const credentials = {
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  sessionToken: "session-token-example",
};
const awsCredentials = async () => credentials;

const audience =
  "//iam.googleapis.com/projects/113828800017/locations/global/workloadIdentityPools/forhu-dev-aws/providers/aws";

const env = {
  FIREBASE_PROJECT_ID: "bible-and-pray",
  FIREBASE_WORKLOAD_IDENTITY_PROVIDER:
    "projects/113828800017/locations/global/workloadIdentityPools/forhu-dev-aws/providers/aws",
  FIREBASE_SERVICE_ACCOUNT_EMAIL: "firebase-adminsdk-fbsvc@bible-and-pray.iam.gserviceaccount.com",
  AWS_REGION: "ap-southeast-1",
};

const message: PushMessage = {
  title: "Ana prayed for your request",
  body: "Open Bible and Pray to see it.",
  data: { type: "prayer", requestId: "r1" },
  channelId: "prayer_updates",
};

const quiet = { error: () => undefined };

type Call = { url: string; body: unknown; headers: Record<string, string> };

/** Google STS, IAM credentials, AWS STS and FCM, answering as told. */
function fakeGoogle({
  sts = { status: 200, data: { access_token: "federated", expires_in: 3600 } },
  impersonate = {
    status: 200,
    data: { accessToken: "firebase-token", expireTime: "2026-12-18T07:00:00Z" },
  },
}: { sts?: { status: number; data: unknown }; impersonate?: { status: number; data: unknown } } = {}) {
  const calls: Call[] = [];
  const post = async (url: string, body: unknown, headers: Record<string, string>) => {
    calls.push({ url, body, headers });
    if (url === "https://sts.googleapis.com/v1/token") return sts;
    if (url.startsWith("https://iamcredentials.googleapis.com/")) return impersonate;
    if (url.startsWith("https://sts.ap-southeast-1.amazonaws.com/"))
      return {
        status: 200,
        data: "<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:sts::617163942417:assumed-role/dev-host/i-0f95</Arn></GetCallerIdentityResult></GetCallerIdentityResponse>",
      };
    return { status: 200, data: {} };
  };
  return { calls, post };
}

/** SigV4 worked out by hand, to check the signer is used the way AWS STS expects. */
function expectedSignature(headers: Record<string, string>, amzDate: string) {
  const signedNames = Object.keys(headers)
    .map((name) => name.toLowerCase())
    .filter((name) => name !== "authorization")
    .sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const canonicalRequest = [
    "POST",
    "/",
    "Action=GetCallerIdentity&Version=2011-06-15",
    signedNames.map((name) => `${name}:${lower[name].trim()}\n`).join(""),
    signedNames.join(";"),
    createHash("sha256").update("").digest("hex"),
  ].join("\n");
  const day = amzDate.slice(0, 8);
  const scope = `${day}/ap-southeast-1/sts/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    createHash("sha256").update(canonicalRequest).digest("hex"),
  ].join("\n");
  const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();
  const key = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), "ap-southeast-1"), "sts"), "aws4_request");
  return {
    signedHeaders: signedNames.join(";"),
    signature: createHmac("sha256", key).update(stringToSign).digest("hex"),
    scope,
  };
}

describe("Firebase sign-in without a key", () => {
  describe("settings", () => {
    it("reads the three settings and accepts the provider with or without the iam.googleapis.com prefix", () => {
      const { config, missing } = keylessConfigFromEnv(env);
      expect(missing).to.deep.equal([]);
      expect(config).to.deep.equal({
        projectId: "bible-and-pray",
        audience,
        serviceAccountEmail: "firebase-adminsdk-fbsvc@bible-and-pray.iam.gserviceaccount.com",
        region: "ap-southeast-1",
      });
      expect(normaliseAudience(audience)).to.equal(audience);
      expect(normaliseAudience(`https:${audience}`)).to.equal(audience);
    });

    it("names what is missing when the setup is half done", () => {
      const { config, missing } = keylessConfigFromEnv({ FIREBASE_PROJECT_ID: "bible-and-pray" });
      expect(config).to.equal(null);
      expect(missing).to.deep.equal(["FIREBASE_WORKLOAD_IDENTITY_PROVIDER", "FIREBASE_SERVICE_ACCOUNT_EMAIL"]);

      const half = pushSenderFromEnv({ FIREBASE_PROJECT_ID: "bible-and-pray" });
      expect(half.sender.enabled).to.equal(false);
      expect(half.problem).to.contain("FIREBASE_WORKLOAD_IDENTITY_PROVIDER");
      const { warnings } = validateEnvironment({ ...process.env, FIREBASE_PROJECT_ID: "bible-and-pray", FIREBASE_WORKLOAD_IDENTITY_PROVIDER: "", FIREBASE_SERVICE_ACCOUNT_EMAIL: "" });
      expect(warnings.join("\n")).to.contain("Firebase sign-in without a key is missing");
    });

    it("uses the keyless settings when there is no usable key, such as a placeholder secret", () => {
      const keyless = pushSenderFromEnv({ ...env, FIREBASE_SERVICE_ACCOUNT: "placeholder-replace-me" }, { awsCredentials });
      expect(keyless.sender.enabled).to.equal(true);
      expect(keyless.problem).to.equal(null);
      expect(keyless.checkSignIn).to.be.a("function");
    });
  });

  describe("the signed AWS request", () => {
    it("is a SigV4-signed STS GetCallerIdentity that carries the Google audience", async () => {
      const signed = await signCallerIdentityRequest(
        { audience, region: "ap-southeast-1" },
        credentials,
        new Date("2026-12-18T06:00:00Z"),
      );
      expect(signed.url).to.equal("https://sts.ap-southeast-1.amazonaws.com/?Action=GetCallerIdentity&Version=2011-06-15");
      expect(signed.method).to.equal("POST");
      expect(signed.headers["x-goog-cloud-target-resource"]).to.equal(audience);
      expect(signed.headers["x-amz-date"]).to.equal("20261218T060000Z");
      expect(signed.headers["x-amz-security-token"]).to.equal("session-token-example");

      const expected = expectedSignature(signed.headers, signed.headers["x-amz-date"]);
      expect(expected.signedHeaders).to.equal("host;x-amz-date;x-amz-security-token;x-goog-cloud-target-resource");
      expect(signed.headers.authorization).to.equal(
        `AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/${expected.scope}, SignedHeaders=${expected.signedHeaders}, Signature=${expected.signature}`,
      );
    });

    it("goes to Google as a URL-encoded JSON subject token with the headers as key/value pairs", async () => {
      const signed = await signCallerIdentityRequest({ audience, region: "ap-southeast-1" }, credentials);
      const decoded = JSON.parse(decodeURIComponent(googleSubjectToken(signed)));
      expect(decoded.url).to.equal(signed.url);
      expect(decoded.method).to.equal("POST");
      expect(decoded.headers).to.deep.include({ key: "x-goog-cloud-target-resource", value: audience });
      expect(decoded.headers.map((h: { key: string }) => h.key)).to.include("authorization");
    });

    it("tells the AWS identity it signs as, for the Google Cloud grant", async () => {
      const google = fakeGoogle();
      expect(await awsCallerArn({ audience, region: "ap-southeast-1" }, { post: google.post, awsCredentials })).to.equal(
        "arn:aws:sts::617163942417:assumed-role/dev-host/i-0f95",
      );
    });

    it("reads the AWS identity from a JSON answer too, which STS gives when asked for JSON", async () => {
      const post = async () => ({
        status: 200,
        data: { GetCallerIdentityResponse: { GetCallerIdentityResult: { Arn: "arn:aws:sts::617163942417:assumed-role/dev-host/i-0f95" } } },
      });
      expect(await awsCallerArn({ audience, region: "ap-southeast-1" }, { post, awsCredentials })).to.equal(
        "arn:aws:sts::617163942417:assumed-role/dev-host/i-0f95",
      );
    });
  });

  describe("sending", () => {
    it("trades the AWS identity for a token that acts as the Firebase service account, then sends", async () => {
      const google = fakeGoogle();
      const config = keylessConfigFromEnv(env).config!;
      // The fake token expires at 2026-12-18T07:00:00Z: the clock is pinned an hour before, so the
      // cache check does not depend on the day the suite runs.
      const now = () => Date.parse("2026-12-18T06:00:00Z");
      const sender = createKeylessPushSender(config, { post: google.post, awsCredentials, log: quiet, now });

      expect(await sender.ready?.()).to.equal(true);
      expect(await sender.send("phone-token", message)).to.equal("sent");
      expect(await sender.send("phone-token", message)).to.equal("sent");

      const [exchange, impersonate, ...sends] = google.calls;
      const form = new URLSearchParams(String(exchange.body));
      expect(form.get("audience")).to.equal(audience);
      expect(form.get("subject_token_type")).to.equal("urn:ietf:params:aws:token-type:aws4_request");
      expect(form.get("grant_type")).to.equal("urn:ietf:params:oauth:grant-type:token-exchange");
      expect(impersonate.url).to.equal(
        "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/firebase-adminsdk-fbsvc%40bible-and-pray.iam.gserviceaccount.com:generateAccessToken",
      );
      expect(impersonate.headers.Authorization).to.equal("Bearer federated");
      expect(impersonate.body).to.deep.equal({ scope: ["https://www.googleapis.com/auth/firebase.messaging"], lifetime: "3600s" });
      // The token is cached: two sends, one sign-in.
      expect(sends.map((call) => call.url)).to.deep.equal([
        "https://fcm.googleapis.com/v1/projects/bible-and-pray/messages:send",
        "https://fcm.googleapis.com/v1/projects/bible-and-pray/messages:send",
      ]);
      expect(sends[0].headers.Authorization).to.equal("Bearer firebase-token");
    });

    it("is not ready while Google refuses, and logs the reason once rather than every minute", async () => {
      const google = fakeGoogle({
        sts: { status: 403, data: { error: "unauthorized_client", error_description: "The given credential is rejected by the attribute condition." } },
      });
      const logged: string[] = [];
      const sender = createKeylessPushSender(keylessConfigFromEnv(env).config!, {
        post: google.post,
        awsCredentials,
        log: { error: (line: string) => logged.push(line) },
      });

      expect(await sender.ready?.()).to.equal(false);
      expect(await sender.ready?.()).to.equal(false);
      expect(logged).to.have.length(1);
      expect(logged[0]).to.contain("Google refused this server's AWS identity");
      expect(logged[0]).to.contain("attribute condition");
      expect(await sender.send("t", message)).to.equal("failed");
    });

    it("says when the service account grant is missing", async () => {
      const google = fakeGoogle({
        impersonate: { status: 403, data: { error: { message: "Permission 'iam.serviceAccounts.getAccessToken' denied", status: "PERMISSION_DENIED" } } },
      });
      const logged: string[] = [];
      const sender = createKeylessPushSender(keylessConfigFromEnv(env).config!, {
        post: google.post,
        awsCredentials,
        log: { error: (line: string) => logged.push(line) },
      });
      expect(await sender.ready?.()).to.equal(false);
      expect(logged[0]).to.contain("would not let this server act as firebase-adminsdk-fbsvc@bible-and-pray.iam.gserviceaccount.com");
    });

    it("says when the server has no AWS credentials", async () => {
      const logged: string[] = [];
      const sender = createKeylessPushSender(keylessConfigFromEnv(env).config!, {
        post: fakeGoogle().post,
        awsCredentials: async () => {
          throw new Error("Could not load credentials from any providers");
        },
        log: { error: (line: string) => logged.push(line) },
      });
      expect(await sender.ready?.()).to.equal(false);
      expect(logged[0]).to.contain("no AWS credentials");
    });

    it("describes the sign-in in one startup line, with the AWS identity", async () => {
      const google = fakeGoogle();
      const push = pushSenderFromEnv(env, { post: google.post, awsCredentials });
      expect(await push.checkSignIn!()).to.equal(
        "Firebase sign-in without a key, as AWS identity arn:aws:sts::617163942417:assumed-role/dev-host/i-0f95: works, push notifications are on",
      );
    });
  });
});
