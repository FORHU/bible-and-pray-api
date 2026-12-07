// src/app.ts
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { jsonBody } from "./middleware/body.middleware";
import router from "./routes";
import swaggerSpec from "./docs/swagger";
import { CORS_ORIGINS, corsPolicyFor, isDev } from "./config";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";

const app = express();

app.set("trust proxy", 1);

/**
 * One policy, shared with the socket server below so the two cannot drift into disagreeing
 * about who may connect.
 *
 * `origin: "*"` and `credentials: true` cannot be combined: the CORS specification forbids
 * the wildcard on a credentialed request, so browsers reject the response outright and the
 * call fails. curl, Postman and native mobile clients enforce no CORS at all, so they kept
 * working — which is why the old setting looked fine. It only ever broke the clients nobody
 * tests with.
 *
 * Credentials are therefore offered only when there is a real allowlist to attach them to.
 * With CORS_ORIGINS unset the API stays open to uncredentialed browser calls exactly as it
 * was, minus the one header combination no browser would have accepted.
 */
const corsPolicy = corsPolicyFor(CORS_ORIGINS);

app.use(cors(corsPolicy));

// JSON bodies, keeping the raw bytes for signed payment webhooks.
app.use(jsonBody);

// Set up rate limiting middleware
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
});

if (!isDev) app.use(limiter);

// Set up security headers
app.use(helmet());
app.disable("x-powered-by");

// API docs
// swagger-ui-express's types don't line up with this project's @types/express version; the
// handlers themselves are fine, so the mismatch is cast away rather than worked around.
app.use("/api/docs", swaggerUi.serve as unknown as express.RequestHandler, swaggerUi.setup(swaggerSpec) as unknown as express.RequestHandler);
app.get("/api/docs.json", (_, res) => res.json(swaggerSpec));

// Compatibility alias. The scripture routes used to be documented in a second, separate
// specification served here; this is the same object as /api/docs.json, so the two cannot drift.
app.get("/api/openapi.json", (_, res) => res.json(swaggerSpec));

// Use router for routing
app.use("/api", router);

const server = createServer(app);

export const io = new Server(server, {
  // Same policy as the HTTP API, for the same reason — a socket handshake is an ordinary
  // cross-origin request and a browser applies the identical rule to it.
  cors: { ...corsPolicy, methods: ["GET", "POST"] },
});

import events from "./events";

events(io);

export default server;
