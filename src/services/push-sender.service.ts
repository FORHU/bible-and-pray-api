import axios from "axios";
import jwt from "jsonwebtoken";
import { PushMessage } from "../models/notification.model";
import {
  AccessToken,
  AwsCredentialSource,
  HttpPost,
  KeylessConfig,
  awsCallerArn,
  createKeylessTokenSource,
  keylessConfigFromEnv,
  keylessConfigured,
} from "./firebase-keyless-signin";

/**
 * Sends one push to one phone through Firebase Cloud Messaging (the HTTP v1 API).
 *
 * The API calls FCM directly rather than through firebase-admin: the current firebase-admin pulls
 * in a package that needs Node 24, while this service runs on Node 22 (see Dockerfile), and the
 * one call needed here is small. It signs in to Google one of two ways, and caches the one-hour
 * access token either way:
 *  - with a service account key (FIREBASE_SERVICE_ACCOUNT): a JWT signed with the key is
 *    exchanged for a token (the standard service-account flow);
 *  - without a key (FIREBASE_PROJECT_ID, FIREBASE_WORKLOAD_IDENTITY_PROVIDER and
 *    FIREBASE_SERVICE_ACCOUNT_EMAIL): the server's own AWS identity is traded for a token that
 *    acts as the service account (see firebase-keyless-signin.ts). Used where the organisation
 *    forbids service account keys.
 */

/** `invalid_token`: FCM says the phone no longer has this token, so it should be forgotten. */
export type PushResult = "sent" | "invalid_token" | "failed";

export type PushSender = {
  readonly enabled: boolean;
  /**
   * False while the sender cannot sign in to Google. The notification job then leaves
   * everything pending, as if push were off, rather than spending queued prayers on sends that
   * are sure to fail. Optional: a sender without it is always ready.
   */
  ready?(): Promise<boolean>;
  send(token: string, message: PushMessage): Promise<PushResult>;
};

export type ServiceAccount = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
};

/** Push turned off: every send is a no-op. Used when neither way to sign in is configured. */
export const disabledPushSender: PushSender = {
  enabled: false,
  async ready() {
    return false;
  },
  async send() {
    return "failed";
  },
};

/**
 * Reads FIREBASE_SERVICE_ACCOUNT: the service account JSON as downloaded from Firebase, or the
 * same JSON base64-encoded (what deploy-dev.yml writes, since an env file holds one line).
 * Throws with a message that never includes the key itself.
 */
export function parseServiceAccount(raw: string): ServiceAccount {
  const text = raw.trim();
  let json: unknown;
  try {
    json = JSON.parse(
      text.startsWith("{")
        ? text
        : Buffer.from(text, "base64").toString("utf8"),
    );
  } catch {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT is neither service account JSON nor base64-encoded JSON.",
    );
  }
  const account = json as Record<string, unknown>;
  const field = (name: string) =>
    typeof account?.[name] === "string" ? (account[name] as string).trim() : "";
  const missing = ["project_id", "client_email", "private_key"].filter(
    (name) => !field(name),
  );
  if (missing.length)
    throw new Error(
      `FIREBASE_SERVICE_ACCOUNT is missing ${missing.join(", ")}.`,
    );
  return {
    projectId: field("project_id"),
    clientEmail: field("client_email"),
    // A key pasted through some tools keeps its newlines escaped; PEM needs real ones.
    privateKey: field("private_key").replace(/\\n/g, "\n"),
    tokenUri: field("token_uri") || "https://oauth2.googleapis.com/token",
  };
}

const axiosPost: HttpPost = async (url, body, headers) => {
  const response = await axios.post(url, body, {
    headers,
    timeout: 10_000,
    validateStatus: () => true,
  });
  return { status: response.status, data: response.data };
};

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

/** What an FCM error says about the token, from `error.details[].errorCode` and the message. */
function isDeadToken(status: number, data: unknown): boolean {
  const error = (
    data as {
      error?: {
        status?: string;
        message?: string;
        details?: { errorCode?: string }[];
      };
    }
  )?.error;
  const codes = (error?.details ?? []).map((detail) => detail?.errorCode);
  // UNREGISTERED only: a plain 404 is also what a wrong project id gets, and must not wipe tokens.
  if (codes.includes("UNREGISTERED")) return true;
  // INVALID_ARGUMENT is also what a malformed message gets; only a bad token means forget it.
  return status === 400 && /registration token/i.test(error?.message ?? "");
}

type SenderOptions = {
  post?: HttpPost;
  now?: () => number;
  log?: Pick<Console, "error">;
};

/** The service-account-key sign-in: a JWT signed with the private key, exchanged for a token. */
function serviceAccountTokenSource(
  account: ServiceAccount,
  post: HttpPost,
  now: () => number,
): () => Promise<AccessToken> {
  return async () => {
    const issuedAt = Math.floor(now() / 1000);
    const assertion = jwt.sign(
      {
        iss: account.clientEmail,
        scope: FCM_SCOPE,
        aud: account.tokenUri,
        iat: issuedAt,
        exp: issuedAt + 3600,
      },
      account.privateKey,
      { algorithm: "RS256" },
    );
    const form = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString();
    const response = await post(account.tokenUri, form, {
      "Content-Type": "application/x-www-form-urlencoded",
    });
    const data = response.data as {
      access_token?: string;
      expires_in?: number;
    };
    if (response.status !== 200 || !data?.access_token) {
      throw new Error(`Firebase sign-in failed with HTTP ${response.status}.`);
    }
    return {
      token: data.access_token,
      expiresAt: now() + (data.expires_in ?? 3600) * 1000,
    };
  };
}

export function createFcmPushSender(
  account: ServiceAccount,
  { post = axiosPost, now = () => Date.now(), log = console }: SenderOptions = {},
): PushSender {
  return createFcmSender(
    account.projectId,
    serviceAccountTokenSource(account, post, now),
    { post, now, log },
  );
}

export function createKeylessPushSender(
  config: KeylessConfig,
  {
    post = axiosPost,
    now = () => Date.now(),
    log = console,
    awsCredentials,
  }: SenderOptions & { awsCredentials?: AwsCredentialSource } = {},
): PushSender {
  return createFcmSender(
    config.projectId,
    createKeylessTokenSource(config, FCM_SCOPE, { post, now, awsCredentials }),
    { post, now, log },
  );
}

/** Sends through FCM in [projectId], with access tokens from [fetchToken], cached until near expiry. */
function createFcmSender(
  projectId: string,
  fetchToken: () => Promise<AccessToken>,
  { post = axiosPost, now = () => Date.now(), log = console }: SenderOptions,
): PushSender {
  let cached: AccessToken | null = null;
  // The last sign-in failure logged, so a failure that lasts hours is logged once, not every minute.
  let lastProblem: string | null = null;

  async function accessToken(): Promise<string> {
    if (cached && cached.expiresAt - 60_000 > now()) return cached.token;
    cached = await fetchToken();
    return cached.token;
  }

  return {
    enabled: true,
    async ready() {
      try {
        await accessToken();
        lastProblem = null;
        return true;
      } catch (error) {
        const problem = error instanceof Error ? error.message : String(error);
        if (problem !== lastProblem)
          log.error(`Push notifications are waiting for Firebase sign-in: ${problem}`);
        lastProblem = problem;
        return false;
      }
    },
    async send(token, message) {
      try {
        const bearer = await accessToken();
        const response = await post(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
          {
            message: {
              token,
              notification: { title: message.title, body: message.body },
              data: message.data,
              android: {
                priority: "HIGH",
                notification: {
                  channel_id: message.channelId,
                  ...(message.tag ? { tag: message.tag } : {}),
                },
              },
            },
          },
          {
            Authorization: `Bearer ${bearer}`,
            "Content-Type": "application/json",
          },
        );
        if (response.status === 200) return "sent";
        if (response.status === 401) cached = null;
        if (isDeadToken(response.status, response.data)) return "invalid_token";
        log.error(`Push failed with HTTP ${response.status}`);
        return "failed";
      } catch (error) {
        log.error(
          "Push failed",
          error instanceof Error ? error.message : String(error),
        );
        return "failed";
      }
    },
  };
}

/**
 * The sender this process uses, and why push is off if it is. A valid FIREBASE_SERVICE_ACCOUNT
 * key wins; otherwise the three keyless settings sign in with the server's AWS identity.
 * `checkSignIn`, when present, tries the sign-in once and describes the result in one line for
 * the startup log (it never throws).
 */
export function pushSenderFromEnv(
  env: NodeJS.ProcessEnv,
  {
    post = axiosPost,
    awsCredentials,
  }: { post?: HttpPost; awsCredentials?: AwsCredentialSource } = {},
): {
  sender: PushSender;
  problem: string | null;
  checkSignIn?: () => Promise<string>;
} {
  const raw = env.FIREBASE_SERVICE_ACCOUNT?.trim();
  let keyProblem: string | null = null;
  if (raw) {
    try {
      const sender = createFcmPushSender(parseServiceAccount(raw), { post });
      return {
        sender,
        problem: null,
        checkSignIn: async () =>
          `Firebase sign-in with the service account key: ${
            (await sender.ready?.()) ? "works, push notifications are on" : "failed (see the error above)"
          }`,
      };
    } catch (error) {
      keyProblem = (error as Error).message;
    }
  }

  const keyless = keylessConfigFromEnv(env);
  if (keyless.config) {
    const config = keyless.config;
    const sender = createKeylessPushSender(config, { post, awsCredentials });
    return {
      sender,
      problem: null,
      checkSignIn: async () => {
        let identity: string;
        try {
          identity = await awsCallerArn(config, { post, awsCredentials });
        } catch (error) {
          identity = `unknown (${(error as Error).message})`;
        }
        const works = await sender.ready?.();
        return `Firebase sign-in without a key, as AWS identity ${identity}: ${
          works ? "works, push notifications are on" : "failed (see the error above)"
        }`;
      },
    };
  }

  if (keyProblem) return { sender: disabledPushSender, problem: keyProblem };
  if (keylessConfigured(env))
    return {
      sender: disabledPushSender,
      problem: `Firebase sign-in without a key is missing ${keyless.missing.join(", ")}`,
    };
  return {
    sender: disabledPushSender,
    problem: "FIREBASE_SERVICE_ACCOUNT is not set",
  };
}
