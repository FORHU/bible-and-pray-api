import axios from "axios";
import jwt from "jsonwebtoken";
import { PushMessage } from "../models/notification.model";

/**
 * Sends one push to one phone through Firebase Cloud Messaging (the HTTP v1 API).
 *
 * The API calls FCM directly rather than through firebase-admin: the current firebase-admin pulls
 * in a package that needs Node 24, while this service runs on Node 22 (see Dockerfile), and the
 * one call needed here is small. Auth is the standard service-account flow: a JWT signed with the
 * account's private key is exchanged for a one-hour access token, which is cached.
 */

/** `invalid_token`: FCM says the phone no longer has this token, so it should be forgotten. */
export type PushResult = "sent" | "invalid_token" | "failed";

export type PushSender = {
  readonly enabled: boolean;
  send(token: string, message: PushMessage): Promise<PushResult>;
};

export type ServiceAccount = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
};

/** Push turned off: every send is a no-op. Used when FIREBASE_SERVICE_ACCOUNT is not set. */
export const disabledPushSender: PushSender = {
  enabled: false,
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

type HttpPost = (
  url: string,
  body: unknown,
  headers: Record<string, string>,
) => Promise<{ status: number; data: unknown }>;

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

export function createFcmPushSender(
  account: ServiceAccount,
  {
    post = axiosPost,
    now = () => Date.now(),
    log = console,
  }: { post?: HttpPost; now?: () => number; log?: Pick<Console, "error"> } = {},
): PushSender {
  let cached: { token: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (cached && cached.expiresAt - 60_000 > now()) return cached.token;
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
    cached = {
      token: data.access_token,
      expiresAt: now() + (data.expires_in ?? 3600) * 1000,
    };
    return cached.token;
  }

  return {
    enabled: true,
    async send(token, message) {
      try {
        const bearer = await accessToken();
        const response = await post(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`,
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

/** The sender this process uses, from FIREBASE_SERVICE_ACCOUNT, and why push is off if it is. */
export function pushSenderFromEnv(env: NodeJS.ProcessEnv): {
  sender: PushSender;
  problem: string | null;
} {
  const raw = env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (!raw)
    return {
      sender: disabledPushSender,
      problem: "FIREBASE_SERVICE_ACCOUNT is not set",
    };
  try {
    return {
      sender: createFcmPushSender(parseServiceAccount(raw)),
      problem: null,
    };
  } catch (error) {
    return { sender: disabledPushSender, problem: (error as Error).message };
  }
}
