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
        "Every route answers `{ message }` except the four scripture routes (`/v1/bible/versions`, " +
        "`/v1/bible/{version}/books` and the chapter and verse reads), which answer bare JSON and need no token.",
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
      },
    },
  },
  // Both extensions: src/routes holds only .ts and dist/routes only .js, so nothing is counted twice.
  apis: [`${routesDir}/*.ts`, `${routesDir}/*.js`],
});

export default spec;
