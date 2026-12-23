import { createHash, createHmac } from "crypto";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { SignatureV4 } from "@smithy/signature-v4";

/**
 * Signs in to Google as the Firebase service account without a service account key, using the
 * AWS identity this server already runs as (the same one that reaches S3). This is Google's
 * Workload Identity Federation for AWS: the server signs an AWS STS GetCallerIdentity request,
 * Google's STS checks it with AWS and hands back a short-lived Google token, and that token is
 * swapped for one that acts as the Firebase service account. Nothing here is secret: the only
 * credentials involved are the server's own AWS ones, which never leave the signed request.
 *
 * It exists because the organisation that owns the Firebase project forbids service account
 * keys (the iam.disableServiceAccountKeyCreation policy). The Google Cloud side is set up once;
 * see the API pull request that added this file for the steps.
 */

export type KeylessConfig = {
  /** The Firebase project the pushes are sent in, such as bible-and-pray. */
  projectId: string;
  /** //iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider> */
  audience: string;
  /** The service account the server acts as, such as firebase-adminsdk-…@<project>.iam.gserviceaccount.com. */
  serviceAccountEmail: string;
  /** The AWS region whose STS endpoint is signed for. */
  region: string;
};

export type AwsCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
};

export type AwsCredentialSource = () => Promise<AwsCredentials>;

export type HttpPost = (
  url: string,
  body: unknown,
  headers: Record<string, string>,
) => Promise<{ status: number; data: unknown }>;

export type AccessToken = { token: string; expiresAt: number };

const KEYLESS_SETTINGS = [
  "FIREBASE_PROJECT_ID",
  "FIREBASE_WORKLOAD_IDENTITY_PROVIDER",
  "FIREBASE_SERVICE_ACCOUNT_EMAIL",
] as const;

const value = (env: NodeJS.ProcessEnv, name: string) => env[name]?.trim() ?? "";

/**
 * The provider in the form Google's STS wants as the audience. Accepts the resource name as the
 * Google Cloud console shows it (projects/…/providers/…) or already prefixed.
 */
export function normaliseAudience(provider: string): string {
  const trimmed = provider.trim().replace(/^https?:/, "");
  if (trimmed.startsWith("//iam.googleapis.com/")) return trimmed;
  return `//iam.googleapis.com/${trimmed.replace(/^\/+/, "")}`;
}

/**
 * Reads the three keyless settings. `config` is null unless all three are set; `missing` names
 * the ones that are not, so a half-finished setup can be reported.
 */
export function keylessConfigFromEnv(env: NodeJS.ProcessEnv): {
  config: KeylessConfig | null;
  missing: string[];
} {
  const missing = KEYLESS_SETTINGS.filter((name) => !value(env, name));
  if (missing.length) return { config: null, missing };
  return {
    config: {
      projectId: value(env, "FIREBASE_PROJECT_ID"),
      audience: normaliseAudience(value(env, "FIREBASE_WORKLOAD_IDENTITY_PROVIDER")),
      serviceAccountEmail: value(env, "FIREBASE_SERVICE_ACCOUNT_EMAIL"),
      region: value(env, "AWS_REGION") || value(env, "AWS_DEFAULT_REGION") || "us-east-1",
    },
    missing: [],
  };
}

/** True when any keyless setting is present, set or not complete. */
export const keylessConfigured = (env: NodeJS.ProcessEnv) =>
  KEYLESS_SETTINGS.some((name) => value(env, name));

/** SHA-256 and HMAC-SHA256 from Node's crypto, in the shape the AWS signer takes. */
class NodeSha256 {
  private hash;
  constructor(secret?: string | ArrayBuffer | ArrayBufferView) {
    this.hash = secret === undefined ? createHash("sha256") : createHmac("sha256", toBuffer(secret));
  }
  update(data: string | ArrayBuffer | ArrayBufferView) {
    this.hash.update(toBuffer(data));
  }
  async digest() {
    return new Uint8Array(this.hash.digest());
  }
  reset() {
    // Never reused by the signer after digest().
  }
}

function toBuffer(data: string | ArrayBuffer | ArrayBufferView): Buffer {
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(data);
}

export type SignedRequest = {
  url: string;
  method: "POST";
  headers: Record<string, string>;
};

/**
 * An AWS STS GetCallerIdentity request, signed (SigV4) with [credentials], carrying the Google
 * audience in x-goog-cloud-target-resource so Google can tell which provider it was made for.
 */
export async function signCallerIdentityRequest(
  config: Pick<KeylessConfig, "audience" | "region">,
  credentials: AwsCredentials,
  signingDate = new Date(),
): Promise<SignedRequest> {
  const hostname = `sts.${config.region}.amazonaws.com`;
  const signer = new SignatureV4({
    credentials,
    region: config.region,
    service: "sts",
    sha256: NodeSha256,
    applyChecksum: false,
  });
  const signed = await signer.sign(
    {
      method: "POST",
      protocol: "https:",
      hostname,
      path: "/",
      query: { Action: "GetCallerIdentity", Version: "2011-06-15" },
      headers: { host: hostname, "x-goog-cloud-target-resource": config.audience },
    },
    { signingDate },
  );
  return {
    url: `https://${hostname}/?Action=GetCallerIdentity&Version=2011-06-15`,
    method: "POST",
    headers: { ...signed.headers },
  };
}

/** The signed request in the form Google's STS takes as an aws4_request subject token. */
export function googleSubjectToken(request: SignedRequest): string {
  return encodeURIComponent(
    JSON.stringify({
      url: request.url,
      method: request.method,
      headers: Object.entries(request.headers).map(([key, val]) => ({ key, value: val })),
    }),
  );
}

/** What Google said went wrong, short, for logs. Google's error text names no credentials. */
function googleError(data: unknown): string {
  const body = data as {
    error?: string | { message?: string; status?: string };
    error_description?: string;
  };
  const text =
    typeof body?.error === "object"
      ? body.error?.message ?? body.error?.status
      : body?.error_description ?? body?.error;
  return text ? `: ${String(text).slice(0, 300)}` : "";
}

/**
 * Fetches a one-hour Google access token for [scope] that acts as the Firebase service account.
 * Throws with a message that says which side refused, for the logs.
 */
export function createKeylessTokenSource(
  config: KeylessConfig,
  scope: string,
  {
    post,
    awsCredentials = defaultAwsCredentials(),
    now = () => Date.now(),
  }: { post: HttpPost; awsCredentials?: AwsCredentialSource; now?: () => number },
): () => Promise<AccessToken> {
  return async () => {
    let credentials: AwsCredentials;
    try {
      credentials = await awsCredentials();
    } catch (error) {
      throw new Error(
        `this server has no AWS credentials to sign in to Google with (${(error as Error).message})`,
      );
    }
    const signed = await signCallerIdentityRequest(config, credentials, new Date(now()));
    const exchange = await post(
      "https://sts.googleapis.com/v1/token",
      new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
        audience: config.audience,
        scope: "https://www.googleapis.com/auth/cloud-platform",
        requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
        subject_token_type: "urn:ietf:params:aws:token-type:aws4_request",
        subject_token: googleSubjectToken(signed),
      }).toString(),
      { "Content-Type": "application/x-www-form-urlencoded" },
    );
    const federated = (exchange.data as { access_token?: string })?.access_token;
    if (exchange.status !== 200 || !federated) {
      throw new Error(
        `Google refused this server's AWS identity for ${config.audience} (HTTP ${exchange.status}${googleError(exchange.data)})`,
      );
    }
    const impersonation = await post(
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(config.serviceAccountEmail)}:generateAccessToken`,
      { scope: [scope], lifetime: "3600s" },
      { Authorization: `Bearer ${federated}`, "Content-Type": "application/json" },
    );
    const data = impersonation.data as { accessToken?: string; expireTime?: string };
    if (impersonation.status !== 200 || !data?.accessToken) {
      throw new Error(
        `Google would not let this server act as ${config.serviceAccountEmail} (HTTP ${impersonation.status}${googleError(impersonation.data)})`,
      );
    }
    const expiresAt = Date.parse(data.expireTime ?? "");
    return {
      token: data.accessToken,
      expiresAt: Number.isFinite(expiresAt) ? expiresAt : now() + 3600_000,
    };
  };
}

/**
 * The ARN of the AWS identity this server signs as, from AWS STS itself, so the one-time Google
 * Cloud setup can grant exactly this identity. Logged at startup.
 */
export async function awsCallerArn(
  config: Pick<KeylessConfig, "audience" | "region">,
  {
    post,
    awsCredentials = defaultAwsCredentials(),
  }: { post: HttpPost; awsCredentials?: AwsCredentialSource },
): Promise<string> {
  const signed = await signCallerIdentityRequest(config, await awsCredentials());
  const response = await post(signed.url, "", signed.headers);
  // STS answers in JSON when the client asks for JSON (axios does by default), XML otherwise.
  const json = (response.data as {
    GetCallerIdentityResponse?: { GetCallerIdentityResult?: { Arn?: string } };
  })?.GetCallerIdentityResponse?.GetCallerIdentityResult?.Arn;
  const arn =
    json ?? /<Arn>([^<]+)<\/Arn>/.exec(typeof response.data === "string" ? response.data : "")?.[1];
  if (response.status !== 200 || !arn) throw new Error(`AWS STS answered HTTP ${response.status}`);
  return arn;
}

/** The AWS SDK's own credential chain: env keys, shared files, ECS or the EC2 instance role. */
function defaultAwsCredentials(): AwsCredentialSource {
  const provider = defaultProvider();
  return async () => {
    const credentials = await provider();
    return {
      accessKeyId: credentials.accessKeyId,
      secretAccessKey: credentials.secretAccessKey,
      sessionToken: credentials.sessionToken,
    };
  };
}
