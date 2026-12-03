import express, { Request } from "express";

export type RawBodyRequest = Request & { rawBody?: Buffer };

/**
 * JSON bodies, keeping the exact bytes received as `req.rawBody`: payment webhooks are signed
 * over those bytes, and re-serializing the parsed JSON would not reproduce them.
 */
export const jsonBody = express.json({
  verify: (req, _res, buf) => {
    (req as RawBodyRequest).rawBody = Buffer.from(buf);
  },
});
