import { expect } from "chai";
import { execFileSync } from "child_process";
import fs from "fs";
import { after, before, describe, it } from "mocha";
import os from "os";
import path from "path";
import request from "supertest";
import swaggerJsdoc from "swagger-jsdoc";
import ts from "typescript";
import app from "../src/app";
import spec from "../src/docs/swagger";

/**
 * The OpenAPI document: that it is complete, that it matches what the routes actually send, and
 * that it survives both a change of working directory and a TypeScript build.
 *
 * Those last two have each been broken in a way nothing noticed. The route glob used to be
 * relative, so a process started anywhere but the repository root served an empty specification;
 * and a documentation module whose only statement was `export {}` lost its whole annotation block
 * when compiled, because TypeScript erases `export {}` and the block was its leading comment —
 * which silently dropped all twenty Bible-module paths from dist/.
 *
 * Nothing here contacts a database or the network. The scripture routes that need either (the
 * chapter and verse reads) have their response shapes pinned as literals against bible.route.ts
 * rather than measured; `/versions` and `/books` are served from the translation tables in memory,
 * so those two are measured for real.
 */

const REPO = path.resolve(__dirname, "..");
const ROUTES = path.join(REPO, "src", "routes");
const PROBE = path.join(REPO, "test", "helpers", "swagger-probe.ts");
const TS_NODE_REGISTER = path.join(REPO, "node_modules", "ts-node", "register");

/** glob reads a backslash as an escape, so every pattern it is given uses forward slashes. */
const toGlobPath = (value: string) => value.split(path.sep).join("/");

/**
 * The production build's own compiler options, read from tsconfig.json rather than restated here.
 * What this test turns on is comment retention, and `removeComments` decides it, so the options have
 * to be the ones `yarn build` uses. Reading the project file means a change there shows up here
 * instead of the test quietly diverging from the build it stands in for.
 */
const productionCompilerOptions = (): ts.CompilerOptions => {
  const read = ts.readConfigFile(path.join(REPO, "tsconfig.json"), file => fs.readFileSync(file, "utf8"));
  expect(read.error, "tsconfig.json could not be read").to.equal(undefined);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, REPO);
  expect(parsed.errors.filter(error => error.category === ts.DiagnosticCategory.Error)).to.deep.equal([]);
  return parsed.options;
};

const SCRIPTURE_PATHS = [
  "/v1/bible/versions",
  "/v1/bible/{version}/books",
  "/v1/bible/{version}/books/{book}/chapters/{chapter}",
  "/v1/bible/{version}/books/{book}/chapters/{chapter}/verses/{verse}",
  "/v1/bible/{version}/canonical/{book}/{chapter}/{verse}",
];

/**
 * Everything documented before the scripture routes were merged in, pinned by name: a count alone
 * would let a rename or a silent loss through.
 */
const PREEXISTING_PATHS = [
  "/v1",
  "/v1/admin/store/books/{bookId}/price",
  "/v1/admin/voice-overs",
  "/v1/admin/voice-overs/{id}",
  "/v1/admin/voice-overs/{id}/decision",
  "/v1/auth/login",
  "/v1/auth/logout",
  "/v1/auth/me",
  "/v1/auth/refresh",
  "/v1/auth/signup",
  "/v1/bible/{version}/books/{book}/chapters/{chapter}/read",
  "/v1/bible/{version}/books/{book}/chapters/{chapter}/verses/{verse}/voice-over",
  "/v1/bible/{version}/books/{book}/chapters/{chapter}/voice-overs",
  "/v1/bible/{version}/progress",
  "/v1/bible/{version}/reading",
  "/v1/payments/sandbox/payments/{paymentId}/{outcome}",
  "/v1/payments/webhooks/{provider}",
  "/v1/prayers/history",
  "/v1/prayers/mine",
  "/v1/prayers/requests",
  "/v1/prayers/requests/voice",
  "/v1/prayers/requests/{id}/cancelled",
  "/v1/prayers/requests/{id}/prayers",
  "/v1/prayers/wall",
  "/v1/store/books",
  "/v1/store/books/{bookId}/download",
  "/v1/store/books/{bookId}/purchases",
  "/v1/store/books/{bookId}/voices",
  "/v1/store/entitlements",
  "/v1/store/purchases/{id}",
  "/v1/store/purchases/{id}/confirm",
  "/v1/todos",
  "/v1/todos/{id}",
  "/v1/voice-overs/mine",
  "/v1/voice-overs/{id}/audio",
  "/v1/voice-overs/{id}/reports",
];

const EXPECTED_PATHS = [...PREEXISTING_PATHS, ...SCRIPTURE_PATHS].sort();

type Operation = {
  security?: unknown[];
  responses: Record<string, { content?: Record<string, { schema?: Record<string, unknown> }> }>;
};

type OpenApiDocument = {
  info: { description?: string };
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, { required?: string[]; properties?: Record<string, unknown> }> };
};

const doc = spec as OpenApiDocument;
const documentedPaths = () => Object.keys(doc.paths ?? {}).sort();
const schema = (name: string) => doc.components.schemas[name];
const okSchema = (route: string) => doc.paths[route].get.responses["200"].content?.["application/json"].schema ?? {};

describe("The OpenAPI document", () => {
  it("documents the scripture routes alongside everything that was already there", () => {
    expect(documentedPaths()).to.deep.equal(EXPECTED_PATHS);
    expect(documentedPaths()).to.have.lengthOf(41);
  });

  it("asks for no token on any scripture route", () => {
    for (const route of SCRIPTURE_PATHS) {
      // The document declares no global `security`, so an operation without one is public.
      expect(doc.paths[route].get.security, route).to.equal(undefined);
    }
  });

  it("says scripture answers bare JSON rather than the message envelope", () => {
    expect(doc.info.description).to.contain("bare JSON");
    for (const route of SCRIPTURE_PATHS) {
      const body = okSchema(route) as { properties?: Record<string, unknown> };
      expect(body.properties ?? {}, route).to.not.have.property("message");
    }
  });

  it("documents scripture errors as a message with no code", () => {
    expect(schema("ScriptureError").required).to.deep.equal(["message"]);
    expect(Object.keys(schema("ScriptureError").properties ?? {})).to.deep.equal(["message"]);
  });

  it("pins the chapter and verse bodies that bible.route.ts builds", () => {
    expect(schema("Chapter").required).to.deep.equal(["version", "book", "chapter", "verses"]);
    expect(schema("Passage").required).to.deep.equal(["version", "book", "chapter", "verse", "text"]);
    expect(schema("Verse").required).to.deep.equal(["verse", "text"]);
  });

  it("documents Korean source counts and canonical lookup resolutions", () => {
    expect(schema("Book").properties).to.have.property("sourceVerses");
    expect(okSchema("/v1/bible/{version}/canonical/{book}/{chapter}/{verse}")).to.deep.equal({
      $ref: "#/components/schemas/KoreanCanonicalResolution",
    });
    expect(schema("KoreanCanonicalResolution").required).to.include.members([
      "referenceSystem", "canonicalReference", "resolution", "sourceRows",
    ]);
    const chapterPath = "/v1/bible/{version}/books/{book}/chapters/{chapter}";
    const verseUnavailable = doc.paths[`${chapterPath}/verses/{verse}`].get.responses["503"];
    expect(verseUnavailable).to.have.property("content");
    expect(verseUnavailable).to.deep.equal(doc.paths[chapterPath].get.responses["503"]);
  });
});

describe("The documented scripture responses", () => {
  it("list a translation with exactly the keys /versions sends", async () => {
    const res = await request(app).get("/api/v1/bible/versions");
    expect(res.status).to.equal(200);
    expect(res.headers["cache-control"]).to.equal("no-cache");
    expect(res.headers.etag).to.be.a("string");
    expect(schema("Translation").required).to.deep.equal(Object.keys(res.body[0]));
  });

  it("list a book with exactly the keys /books sends, verses included", async () => {
    const res = await request(app).get("/api/v1/bible/en-asv/books");
    expect(res.status).to.equal(200);
    expect(res.headers["cache-control"]).to.equal("public, max-age=86400");
    expect(res.body).to.have.lengthOf(66);
    // `verses` was missing from the documented schema while every response carried it.
    expect(schema("Book").required).to.deep.equal(Object.keys(res.body[0]));
  });

  it("cover the 404 and 400 the routes really send, as a message with no code", async () => {
    const unknownVersion = await request(app).get("/api/v1/bible/no-such/books");
    expect(unknownVersion.status).to.equal(404);
    expect(unknownVersion.body).to.deep.equal({ message: "Version not found." });
    expect(doc.paths["/v1/bible/{version}/books"].get.responses).to.have.property("404");

    const badChapter = await request(app).get("/api/v1/bible/en-asv/books/psalms/chapters/0");
    expect(badChapter.status).to.equal(400);
    expect(badChapter.body).to.deep.equal({ message: "Chapter and verse must be positive integers." });
    expect(doc.paths["/v1/bible/{version}/books/{book}/chapters/{chapter}"].get.responses).to.have.property("400");
  });

  it("are revalidated with an ETag, not refetched", async () => {
    const first = await request(app).get("/api/v1/bible/en-asv/books");
    const again = await request(app).get("/api/v1/bible/en-asv/books").set("If-None-Match", first.headers.etag);
    expect(again.status).to.equal(304);
  });
});

describe("The specification URLs", () => {
  it("serve the same document at /api/docs.json and /api/openapi.json", async () => {
    const primary = await request(app).get("/api/docs.json");
    const alias = await request(app).get("/api/openapi.json");
    expect(primary.status).to.equal(200);
    expect(alias.status).to.equal(200);
    expect(alias.text).to.equal(primary.text);
    expect(Object.keys(JSON.parse(alias.text).paths).sort()).to.deep.equal(EXPECTED_PATHS);
  });

  it("still serve the Swagger UI at /api/docs", async () => {
    expect((await request(app).get("/api/docs")).status).to.equal(301);
    const ui = await request(app).get("/api/docs/");
    expect(ui.status).to.equal(200);
    expect(ui.text).to.contain("swagger-ui");
  });
});

describe("Building and moving the specification", () => {
  let compiled: string;
  let elsewhere: string;

  before(() => {
    compiled = fs.mkdtempSync(path.join(os.tmpdir(), "swagger-compiled-"));
    elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "swagger-cwd-"));
  });

  after(() => {
    for (const dir of [compiled, elsewhere]) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("keeps every annotation when the route files are compiled", () => {
    // The real emitter, the real route files, and the build's own options: `export {}` is erased
    // along with the comment block above it, so a documentation module has to end in a statement
    // that is actually emitted. transpileModule rather than dist/, so this needs no build step and
    // stays fast, while still failing when an annotation stops surviving compilation.
    const compilerOptions = productionCompilerOptions();
    // Annotations are comments. If the build is ever told to strip them, say so here rather than
    // leaving the path comparison below to fail for a reason nobody can place.
    expect(compilerOptions.removeComments ?? false, "tsconfig.json strips comments").to.equal(false);
    expect(compilerOptions.target, "target changed in tsconfig.json").to.equal(ts.ScriptTarget.ES2020);
    expect(compilerOptions.module, "module changed in tsconfig.json").to.equal(ts.ModuleKind.CommonJS);

    for (const file of fs.readdirSync(ROUTES).filter(name => name.endsWith(".ts"))) {
      const source = fs.readFileSync(path.join(ROUTES, file), "utf8");
      const emitted = ts.transpileModule(source, { compilerOptions, fileName: file }).outputText;
      fs.writeFileSync(path.join(compiled, file.replace(/\.ts$/, ".js")), emitted, "utf8");
    }

    const built = swaggerJsdoc({
      definition: { openapi: "3.0.3", info: { title: "compiled", version: "1.0.0" } },
      apis: [`${toGlobPath(compiled)}/*.js`],
    }) as OpenApiDocument;

    expect(Object.keys(built.paths ?? {}).sort()).to.deep.equal(EXPECTED_PATHS);
  });

  it("finds the route files whatever the working directory", () => {
    const stdout = execFileSync(process.execPath, ["-r", TS_NODE_REGISTER, PROBE], {
      cwd: elsewhere,
      encoding: "utf8",
      env: {
        ...process.env,
        TS_NODE_PROJECT: path.join(REPO, "tsconfig.json"),
        // The document is typechecked by `tsc -p tsconfig.test.json`; this only has to run it.
        TS_NODE_TRANSPILE_ONLY: "true",
      },
    });

    const line = stdout.split(/\r?\n/).find(text => text.startsWith("PROBE:"));
    expect(line, stdout).to.be.a("string");
    const report = JSON.parse((line as string).slice("PROBE:".length)) as { cwd?: string; paths?: string[]; error?: string };
    expect(report.error, report.error).to.equal(undefined);
    expect(report.cwd).to.not.equal(REPO);
    expect(report.paths).to.deep.equal(EXPECTED_PATHS);
  });
});
