import * as dotenv from "dotenv";
import { DEFAULT_ACCESS_TOKEN_EXPIRY, DEFAULT_REFRESH_TOKEN_EXPIRY } from "./utils/environment";
dotenv.config();

export const DATABASE_URL = (process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/bible_and_pray?schema=public") as string;
export const PORT = Number(process.env.PORT || 3001);
export const SECRET_KEY = process.env.SECRET_KEY as string;
export const isDev = process.env.NODE_ENV !== "production";
export const MAILER_TRANSPORT_HOST = process.env.MAILER_TRANSPORT_HOST as string;
export const MAILER_TRANSPORT_PORT = Number(process.env.MAILER_TRANSPORT_PORT || 465);
export const MAILER_TRANSPORT_SECURE = process.env.MAILER_TRANSPORT_SECURE === "true";
export const MAILER_EMAIL = process.env.MAILER_EMAIL as string;
export const MAILER_PASSWORD = process.env.MAILER_PASSWORD as string;
export const ACCESS_TOKEN_SECRET = process.env.ACCESS_TOKEN_SECRET as string;
export const REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET as string;
// Defaulted rather than cast. Unset, these reached their users as undefined: `jwt.sign` rejects an
// undefined `expiresIn` outright, so every login answered 500, and parseDurationToMs threw
// "Invalid duration: undefined" when a refresh token's expiry was computed. A value that is set but
// unparseable still fails there, which is why validateEnvironment checks it before anything starts.
export const ACCESS_TOKEN_EXPIRY = process.env.ACCESS_TOKEN_EXPIRY || DEFAULT_ACCESS_TOKEN_EXPIRY;
export const REFRESH_TOKEN_EXPIRY = process.env.REFRESH_TOKEN_EXPIRY || DEFAULT_REFRESH_TOKEN_EXPIRY;
export const REDIS_HOST = process.env.REDIS_HOST as string;
export const REDIS_PORT = Number(process.env.REDIS_PORT || 6379);
export const REDIS_PASSWORD = process.env.REDIS_PASSWORD as string;
export const SERVICE_ACCOUNT = process.env.SERVICE_ACCOUNT as string;

const positiveInt = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

// Community voice-overs
export const AUDIO_STORAGE_DIR = process.env.AUDIO_STORAGE_DIR || "storage/audio";
export const VOICE_OVER_MAX_BYTES = positiveInt(process.env.VOICE_OVER_MAX_BYTES, 6 * 1024 * 1024);
export const VOICE_OVER_MAX_SECONDS = positiveInt(process.env.VOICE_OVER_MAX_SECONDS, 30);
/** Reports from different listeners that send a voice-over to the admin queue ("more than five"). */
export const VOICE_OVER_FLAG_THRESHOLD = positiveInt(process.env.VOICE_OVER_FLAG_THRESHOLD, 6);

// Book purchases
/** "sandbox" (development only) or unset. Real providers (App Store / Google Play) plug in here. */
export const PAYMENT_PROVIDER = process.env.PAYMENT_PROVIDER || "";
export const PAYMENT_WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || "";

// Cross-origin requests
/**
 * Browser origins allowed to call this API, comma-separated and with no trailing slash
 * (an Origin header is scheme + host + port, never a path):
 *
 *   CORS_ORIGINS=https://app.biblenpray.com,http://localhost:5173
 *
 * Only browsers are affected. A native mobile client and a server-to-server call send no
 * Origin header at all, so neither is restricted by anything here, whatever this is set to.
 */
export const parseCorsOrigins = (raw: string | undefined): string[] =>
  (raw || "")
    .split(",")
    // A trailing slash is the usual way this is got wrong, and it fails silently: the browser
    // sends "https://app.example.com" and a configured "https://app.example.com/" never matches
    // it, so the call is blocked with nothing in the log to say why.
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

export const CORS_ORIGINS = parseCorsOrigins(process.env.CORS_ORIGINS);

/** What `cors` and socket.io are both configured with. See the note in src/app.ts. */
export type CorsPolicy = { origin: string[] | "*"; credentials: boolean };

/**
 * The wildcard and credentials are mutually exclusive — browsers reject the pair — so
 * credentials are offered only when [origins] actually names someone to offer them to.
 */
export const corsPolicyFor = (origins: string[]): CorsPolicy =>
  origins.length ? { origin: origins, credentials: true } : { origin: "*", credentials: false };
