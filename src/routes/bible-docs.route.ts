import express from "express";
import path from "path";

const string = { type: "string" };
const integer = { type: "integer", minimum: 1 };
const array = (items: object) => ({ type: "array", items });
const object = (properties: Record<string, object>) => ({
  type: "object", required: Object.keys(properties), properties,
});
const reference = { version: string, book: string, chapter: integer };
const verse = { verse: integer, text: string };
const version = object({
  id: string, name: string, abbreviation: string, language: string, languageCode: string,
  textDirection: { type: "string", enum: ["ltr", "rtl"] }, attribution: string,
});
const book = object({ id: string, name: string, order: integer, chapters: integer });
const errorBody = { "application/json": { schema: object({ message: string }) } };
const parameterExamples = { version: "en-asv", book: "psalms", chapter: 23, verse: 1 };

function operation(summary: string, params: (keyof typeof parameterExamples)[], schema: object, passage = false) {
  return { get: {
    summary,
    parameters: params.map(name => ({
      name, in: "path", required: true, example: parameterExamples[name],
      schema: typeof parameterExamples[name] === "number" ? integer : string,
    })),
    responses: {
      "200": {
        description: "Success",
        headers: {
          "Cache-Control": { schema: string, description: "Public cache lifetime in seconds." },
          ETag: { schema: string, description: "Response validator for conditional GET." },
        },
        content: { "application/json": { schema } },
      },
      "304": { description: "Cached response is current." },
      ...(params.length ? { "404": { description: "Reference not found.", content: errorBody } } : {}),
      "429": { description: "Production request limit exceeded." },
      ...(passage ? {
        "400": { description: "Invalid chapter or verse number.", content: errorBody },
        "500": { description: "Database read or write failed.", content: errorBody },
        "502": { description: "Provider unavailable or returned invalid scripture.", content: errorBody },
        "504": { description: "Provider timeout.", content: errorBody },
      } : {}),
    },
  } };
}

const chapterPath = "/{version}/books/{book}/chapters/{chapter}";
const spec = {
  openapi: "3.0.3",
  info: { title: "Bible and Pray Scripture API", version: "1.0.0" },
  servers: [{ url: "/api/v1/bible" }],
  paths: {
    "/versions": operation("List supported translations", [], array(version)),
    "/{version}/books": operation("List books in reading order", ["version"], array(book)),
    [chapterPath]: operation("Read a chapter", ["version", "book", "chapter"], object({ ...reference, verses: array(object(verse)) }), true),
    [`${chapterPath}/verses/{verse}`]: operation("Read a verse", ["version", "book", "chapter", "verse"], object({ ...reference, ...verse }), true),
  },
};

const router = express.Router();
router.get("/openapi.json", (_, res) => res.json(spec));
const assets = path.dirname(require.resolve("swagger-ui-dist/package.json"));
for (const file of ["swagger-ui.css", "swagger-ui-bundle.js"]) {
  router.get(`/docs/${file}`, (_, res) => res.sendFile(path.join(assets, file)));
}
router.get("/docs/init.js", (_, res) => res.type("js").send(
  'SwaggerUIBundle({url:"/api/openapi.json",dom_id:"#swagger-ui",validatorUrl:null});',
));
router.get("/docs", (_, res) => res.type("html").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bible and Pray API docs</title><link rel="stylesheet" href="/api/docs/swagger-ui.css"></head>
<body><div id="swagger-ui"></div><script src="/api/docs/swagger-ui-bundle.js"></script>
<script src="/api/docs/init.js"></script></body></html>`));

export default router;
