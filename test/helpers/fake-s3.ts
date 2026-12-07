import { S3Client } from "@aws-sdk/client-s3";
import express from "express";
import type { AddressInfo } from "net";

export type FakeS3 = {
  client: S3Client;
  bucket: string;
  /** The objects currently "stored", keyed by request path (`/bucket/key`). */
  objects: Map<string, Buffer>;
  close: () => Promise<void>;
};

/**
 * A minimal stand-in for S3 over plain HTTP: PUT stores, GET reads (with byte-range support),
 * DELETE removes. Storage tests point an S3Client at this instead of making a real AWS call.
 */
export async function startFakeS3(bucket = "test-bucket"): Promise<FakeS3> {
  const objects = new Map<string, Buffer>();
  const app = express();
  app.use(express.raw({ type: "*/*" }));

  app.put("/*", (req, res) => {
    objects.set(req.path, req.body);
    res.end();
  });

  app.get("/*", (req, res) => {
    const data = objects.get(req.path);
    if (!data) {
      // A real S3 404 carries an XML body the SDK parses into a NoSuchKey exception; without one
      // it throws a generic XML-parse error instead, which callers that catch NoSuchKey would miss.
      return res
        .status(404)
        .type("application/xml")
        .send("<?xml version=\"1.0\"?><Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>");
    }
    const range = typeof req.headers.range === "string" ? /^bytes=(\d+)-(\d+)$/.exec(req.headers.range) : null;
    if (!range) return res.end(data);
    const [start, end] = [Number(range[1]), Number(range[2])];
    res.status(206).end(data.subarray(start, end + 1));
  });

  app.delete("/*", (req, res) => {
    objects.delete(req.path);
    res.sendStatus(204);
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));

  const client = new S3Client({
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    region: "ap-southeast-1",
    forcePathStyle: true,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  });

  return {
    client,
    bucket,
    objects,
    close: async () => {
      client.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}
