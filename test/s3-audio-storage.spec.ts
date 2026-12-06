import { S3Client } from "@aws-sdk/client-s3";
import { expect } from "chai";
import express from "express";
import type { AddressInfo } from "net";
import request from "supertest";
import { LocalAudioStorage } from "../src/services/audio-storage.service";
import { S3AudioStorage } from "../src/services/s3-audio-storage.service";
import { createVoiceOverRouter } from "../src/routes/voice-over.route";
import voiceOverService from "../src/services/voice-over.service";
import { wav } from "./helpers/audio";

describe("S3 verse recordings", () => {
  it("limits signed uploads to the staged verse and redirects playback to a short-lived signed URL", async () => {
    const bucket = "test-bucket";
    const audio = wav(1500);
    const objects = new Map<string, Buffer>();
    const endpoint = express();
    endpoint.use(express.raw({ type: "*/*" }));
    endpoint.put("/*", (req, res) => {
      objects.set(req.path, req.body);
      res.end();
    });
    endpoint.get("/*", (req, res) => {
      const data = objects.get(req.path);
      if (!data) return res.sendStatus(404);
      if (req.headers.range !== "bytes=2-8") return res.sendStatus(400);
      res.status(206).end(data.subarray(2, 9));
    });
    endpoint.delete("/*", (req, res) => {
      objects.delete(req.path);
      res.sendStatus(204);
    });
    const server = endpoint.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const client = new S3Client({
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      region: "ap-southeast-1", forcePathStyle: true,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    });
    try {
      const storage = new S3AudioStorage(bucket, client, new LocalAudioStorage("storage/audio"));
      const ref = { userId: "reader", version: "en-asv", book: "genesis", chapter: 1, verse: 1 };
      const plan = await storage.prepare(ref, audio.length);
      const pending = `verse-recordings/pending/reader/en-asv/genesis/1/1/${plan.uploadId}`;
      expect(plan.fields.key).to.equal(pending);
      const policy = JSON.parse(Buffer.from(plan.fields.Policy, "base64").toString());
      expect(policy.conditions).to.deep.include(["content-length-range", 1, audio.length]);
      expect(policy.conditions).to.deep.include({ key: pending });
      expect(plan.fields["X-Amz-Signature"]).to.be.a("string");
      const key = await storage.save(audio, "wav");
      expect(objects.get(`/${bucket}/${key}`)).to.deep.equal(audio);
      const file = { ...storage.locate(key), size: audio.length, mimeType: "audio/wav" };
      const service = { ...voiceOverService, audio: async () => file };
      const app = express().use(createVoiceOverRouter({ service }));
      const url = "/voice-overs/6f2a3c1e-0a6b-4d3a-9e0d-1c2b3a4d5e6f/audio";
      const result = await request(app).get(url).expect(307);
      expect(result.headers["cache-control"]).to.contain("no-store");
      const playback = new URL(result.headers.location);
      expect(playback.pathname).to.equal(`/${bucket}/${key}`);
      expect(playback.searchParams.get("X-Amz-Expires")).to.equal("300");
      expect(playback.searchParams.get("X-Amz-Signature")).to.be.a("string");
      const partial = await fetch(playback, { headers: { Range: "bytes=2-8" } });
      expect(partial.status).to.equal(206);
      expect(Buffer.from(await partial.arrayBuffer())).to.deep.equal(audio.subarray(2, 9));
      await storage.remove(key);
      expect(objects.size).to.equal(0);
    } finally {
      client.destroy();
      server.close();
    }
  });
});
