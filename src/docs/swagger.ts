import path from "path";
import swaggerJsdoc from "swagger-jsdoc";

/**
 * Where the annotated route files are, resolved from this module rather than from the working
 * directory: a relative glob finds nothing when the process starts anywhere but the repository
 * root, and the specification then comes out empty. `__dirname` is src/docs under ts-node and
 * dist/docs after `tsc`, so one expression covers development and the compiled build.
 *
 * The separators are forced to "/" because glob reads a backslash as an escape: on Windows
 * path.join produces backslashes and the glob matches nothing. That failure is invisible on
 * Linux CI, so test/scripture-docs.spec.ts checks the path count from an unrelated directory.
 */
const routesDir = path.join(__dirname, "..", "routes").split(path.sep).join("/");

const spec = swaggerJsdoc({
  definition: {
    openapi: "3.0.3",
    info: {
      title: "BibleNPrayer API",
      version: "1.0.0",
      description:
        "Scripture from a pinned revision of wldeh/bible-api, community voice-overs with reporting and moderation, " +
        "each reader's own reading progress, paid offline books with payment webhooks, and email/password auth " +
        "(JWT access tokens, rotating refresh tokens) with user profiles.\n\n" +
        "Every route answers `{ message }` except the public scripture endpoints (`/v1/bible/versions`, " +
        "`/v1/bible/{version}/books`, chapter and verse reads, and the Korean canonical lookup), which answer bare JSON and need no token.",
    },
    servers: [{ url: "/api" }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
      },
      schemas: {
        PublicUser: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            email: { type: "string", format: "email" },
            displayName: { type: "string", nullable: true },
            city: { type: "string", nullable: true },
            country: { type: "string", nullable: true },
            church: {
              type: "object",
              nullable: true,
              properties: {
                id: { type: "string", format: "uuid" },
                name: { type: "string" },
              },
            },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        TokenPair: {
          type: "object",
          properties: {
            accessToken: { type: "string", description: "JWT, expires in 15 minutes." },
            refreshToken: { type: "string", description: "Opaque token, expires in 30 days. Single-use: rotates on every /refresh call." },
          },
        },
        ErrorResponse: {
          type: "object",
          properties: {
            message: { type: "string" },
          },
        },
        PrayerRequestLimitError: {
          type: "object",
          required: ["message", "code"],
          properties: {
            message: { type: "string", example: "You can have up to 3 open prayer requests." },
            code: { type: "string", enum: ["open_request_limit"] },
          },
        },
        Todo: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            title: { type: "string" },
            description: { type: "string" },
            status: { type: "string", example: "active" },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        CreatePrayerRequest: {
          type: "object",
          required: ["title", "category", "kind", "text", "anonymous"],
          properties: {
            title: { type: "string", minLength: 1, maxLength: 60 },
            category: { type: "string", minLength: 1, maxLength: 60 },
            kind: { type: "string", enum: ["text"] },
            text: { type: "string", minLength: 1, maxLength: 400 },
            anonymous: { type: "boolean" },
          },
        },
        PrayerRequester: {
          type: "object",
          required: ["name", "location"],
          properties: { name: { type: "string" }, location: { type: "string" } },
        },
        PrayerRequest: {
          type: "object",
          required: [
            "id",
            "roundId",
            "roundNumber",
            "title",
            "category",
            "kind",
            "text",
            "anonymous",
            "isMine",
            "requester",
            "createdAt",
            "day",
            "dayStartedAt",
            "expiresAt",
            "status",
            "prayerCount",
            "full",
            "saved",
            "prayedToday",
            "requestAudioUrl",
            "requestDurationMs",
            "prayers",
          ],
          properties: {
            id: { type: "string", format: "uuid" },
            roundId: { type: "string", nullable: true },
            roundNumber: { type: "integer", minimum: 1 },
            title: { type: "string" },
            category: { type: "string" },
            kind: { type: "string", enum: ["text"] },
            text: { type: "string", nullable: true },
            anonymous: { type: "boolean" },
            isMine: { type: "boolean" },
            requester: { $ref: "#/components/schemas/PrayerRequester" },
            createdAt: { type: "string", format: "date-time" },
            day: { type: "string", format: "date" },
            dayStartedAt: { type: "string", format: "date-time" },
            expiresAt: { type: "string", format: "date-time" },
            status: { type: "string", enum: ["active", "expired", "cancelled"] },
            prayerCount: { type: "integer", enum: [0], description: "Always zero in R1; voice prayers arrive in R2." },
            full: { type: "boolean" },
            saved: { type: "boolean", description: "Always false in R1; saved requests are not implemented." },
            prayedToday: { type: "boolean", description: "Always false in R1; voice prayers are not implemented." },
            requestAudioUrl: { type: "string", nullable: true },
            requestDurationMs: { type: "integer", nullable: true },
            prayers: {
              type: "array",
              maxItems: 8,
              items: { $ref: "#/components/schemas/PrayerVoice" },
              description: "A preview ordered like GET /v1/prayers/requests/{id}/prayers; use that paginated endpoint for the complete list.",
            },
          },
        },
        PrayerPage: {
          type: "object",
          required: ["items", "categories", "total", "page", "pageSize"],
          properties: {
            items: { type: "array", items: { $ref: "#/components/schemas/PrayerRequest" } },
            categories: { type: "array", items: { type: "string" } },
            total: { type: "integer", minimum: 0 },
            page: { type: "integer", minimum: 1 },
            pageSize: { type: "integer", minimum: 1, maximum: 50 },
          },
        },
        PrayerVoice: {
          type: "object",
          required: [
            "id",
            "requestId",
            "roundId",
            "contributor",
            "responder",
            "durationMs",
            "mimeType",
            "createdAt",
            "audioExpiresAt",
            "audioAvailable",
            "audioUrl",
            "mine",
            "transcript",
          ],
          properties: {
            id: { type: "string", format: "uuid" },
            requestId: { type: "string", format: "uuid" },
            roundId: { type: "string", format: "uuid" },
            contributor: {
              type: "object",
              required: ["id", "name"],
              properties: {
                id: { type: "string", format: "uuid", nullable: true, description: "Opaque request-scoped participant ID; null when the identity is concealed." },
                name: { type: "string" },
              },
            },
            responder: {
              type: "object",
              required: ["name", "location"],
              properties: { name: { type: "string" }, location: { type: "string" } },
            },
            durationMs: { type: "integer", minimum: 1 },
            mimeType: { type: "string", enum: ["audio/wav", "audio/mp4"] },
            createdAt: { type: "string", format: "date-time" },
            audioExpiresAt: { type: "string", format: "date-time" },
            audioAvailable: { type: "boolean" },
            audioUrl: { type: "string", nullable: true, description: "Authenticated API audio route, or null when unavailable or expired." },
            mine: { type: "boolean" },
            transcript: { type: "string", nullable: true },
          },
        },
        PrayerVoicePage: {
          type: "object",
          required: ["items", "total", "page", "pageSize"],
          properties: {
            items: { type: "array", items: { $ref: "#/components/schemas/PrayerVoice" } },
            total: { type: "integer", minimum: 0 },
            page: { type: "integer", minimum: 1 },
            pageSize: { type: "integer", minimum: 1, maximum: 50 },
          },
        },
        PrayerVoicePageEnvelope: {
          type: "object",
          required: ["message"],
          properties: { message: { $ref: "#/components/schemas/PrayerVoicePage" } },
        },
        PrayerRequestEnvelope: {
          type: "object",
          required: ["message"],
          properties: { message: { $ref: "#/components/schemas/PrayerRequest" } },
        },
        PrayerPageEnvelope: {
          type: "object",
          required: ["message"],
          properties: { message: { $ref: "#/components/schemas/PrayerPage" } },
        },
        PrayerHistoryRound: {
          type: "object",
          required: ["id", "roundNumber", "startedAt", "expiresAt", "status", "prayerCount", "answeredAt", "prayers"],
          properties: {
            id: { type: "string", format: "uuid" },
            roundNumber: { type: "integer", minimum: 1 },
            startedAt: { type: "string", format: "date-time" },
            expiresAt: { type: "string", format: "date-time" },
            status: { type: "string", enum: ["active", "expired", "cancelled"] },
            prayerCount: { type: "integer", enum: [0], description: "Always zero in R1; voice prayers arrive in R2." },
            answeredAt: { type: "string", format: "date-time", nullable: true, description: "Always null in R1; answered requests arrive later." },
            prayers: { type: "array", maxItems: 0, items: {}, description: "Always empty in R1; voice prayers arrive in R2." },
          },
        },
        PrayerHistoryEntry: {
          type: "object",
          required: [
            "id",
            "title",
            "category",
            "kind",
            "text",
            "anonymous",
            "createdAt",
            "people",
            "prayerIds",
            "answered",
            "postedToday",
            "rounds",
          ],
          properties: {
            id: { type: "string", format: "uuid" },
            title: { type: "string" },
            category: { type: "string" },
            kind: { type: "string", enum: ["text"] },
            text: { type: "string" },
            anonymous: { type: "boolean" },
            createdAt: { type: "string", format: "date-time" },
            people: { type: "integer", enum: [0], description: "Always zero in R1; participant history arrives in R2." },
            prayerIds: { type: "array", maxItems: 0, items: { type: "string" }, description: "Always empty in R1; participant history arrives in R2." },
            answered: { type: "boolean", enum: [false], description: "Always false in R1; answered requests arrive later." },
            postedToday: { type: "boolean", enum: [false], description: "Always false in R1; Pray Again arrives later." },
            rounds: { type: "array", items: { $ref: "#/components/schemas/PrayerHistoryRound" } },
          },
        },
        PrayerHistoryPage: {
          type: "object",
          required: ["items", "total", "page", "pageSize"],
          properties: {
            items: { type: "array", items: { $ref: "#/components/schemas/PrayerHistoryEntry" } },
            total: { type: "integer", minimum: 0 },
            page: { type: "integer", minimum: 1 },
            pageSize: { type: "integer", minimum: 1, maximum: 50 },
          },
        },
        PrayerHistoryPageEnvelope: {
          type: "object",
          required: ["message"],
          properties: { message: { $ref: "#/components/schemas/PrayerHistoryPage" } },
        },
      },
    },
  },
  // Both extensions: src/routes holds only .ts and dist/routes only .js, so nothing is counted twice.
  apis: [`${routesDir}/*.ts`, `${routesDir}/*.js`],
});

export default spec;
