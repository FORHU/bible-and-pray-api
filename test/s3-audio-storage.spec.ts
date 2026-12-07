import { expect } from "chai";
import express from "express";
import request from "supertest";
import { LocalFileStorage } from "../src/services/audio-storage.service";
import { S3PresignedUploadStorage } from "../src/services/s3-audio-storage.service";
import { createVoiceOverRouter } from "../src/routes/voice-over.route";
import voiceOverService from "../src/services/voice-over.service";
import { wav } from "./helpers/audio";
import { startFakeS3 } from "./helpers/fake-s3";

describe("S3 verse recordings", () => {
  it("limits signed uploads to the staged verse and redirects playback to a short-lived signed URL", async () => {
    const fakeS3 = await startFakeS3();
    const { client, bucket } = fakeS3;
    try {
      const audio = wav(1500);
      const prefix = "verse-recordings/";
      const ref = { userId: "reader", version: "en-asv", book: "genesis", chapter: 1, verse: 1 };
      const pendingKey = (r: typeof ref, id: string) => `${prefix}pending/${r.userId}/${r.version}/${r.book}/${r.chapter}/${r.verse}/${id}`;
      const storage = new S3PresignedUploadStorage(bucket, client, new LocalFileStorage("storage/audio"), prefix, pendingKey);

      const plan = await storage.prepare(ref, audio.length);
      const pending = `verse-recordings/pending/reader/en-asv/genesis/1/1/${plan.uploadId}`;
      expect(plan.fields.key).to.equal(pending);
      const policy = JSON.parse(Buffer.from(plan.fields.Policy, "base64").toString());
      expect(policy.conditions).to.deep.include(["content-length-range", 1, audio.length]);
      expect(policy.conditions).to.deep.include({ key: pending });
      expect(plan.fields["X-Amz-Signature"]).to.be.a("string");

      const key = await storage.save(audio, { contentType: "audio/wav", extension: "wav" });
      expect(fakeS3.objects.get(`/${bucket}/${key}`)).to.deep.equal(audio);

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
      expect(fakeS3.objects.size).to.equal(0);
    } finally {
      await fakeS3.close();
    }
  });
});
