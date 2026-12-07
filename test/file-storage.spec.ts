import { PutObjectCommand } from "@aws-sdk/client-s3";
import crypto from "crypto";
import { expect } from "chai";
import fs from "fs";
import { describe, it } from "mocha";
import os from "os";
import path from "path";
import { LocalFileStorage, storageFilename } from "../src/services/audio-storage.service";
import {
  PendingUploadNotFoundError,
  S3FileStorage,
  S3PresignedUploadStorage,
  supportsPresignedUpload,
} from "../src/services/s3-audio-storage.service";
import { startFakeS3 } from "./helpers/fake-s3";

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "file-storage-"));

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("expected a rejection");
}

describe("LocalFileStorage", () => {
  it("stores and reads back arbitrary content, not only audio", async () => {
    const storage = new LocalFileStorage(tempDir());
    const data = Buffer.from("not actually a sound file");

    const key = await storage.save(data, { contentType: "image/png", extension: "png" });

    expect(key).to.match(storageFilename);
    expect(key.endsWith(".png")).to.equal(true);
    expect(await storage.read(key)).to.deep.equal(data);
  });

  it("still accepts the audio extensions existing recordings use", async () => {
    const storage = new LocalFileStorage(tempDir());
    for (const extension of ["wav", "m4a"]) {
      const key = await storage.save(Buffer.from("x"), { contentType: "audio/x", extension });
      expect(key).to.match(storageFilename);
    }
  });

  it("locate() returns a filesystem path under the configured directory", async () => {
    const dir = tempDir();
    const storage = new LocalFileStorage(dir);
    const key = await storage.save(Buffer.from("x"), { contentType: "text/plain", extension: "txt" });

    const located = storage.locate(key);
    expect(located).to.have.property("path", path.join(path.resolve(dir), key));
  });

  it("remove() deletes the stored file", async () => {
    const storage = new LocalFileStorage(tempDir());
    const key = await storage.save(Buffer.from("x"), { contentType: "text/plain", extension: "txt" });

    await storage.remove(key);

    const error = await rejection(storage.read(key));
    expect(error.message).to.match(/ENOENT/);
  });

  it("rejects a key that is not one of its own filenames, including a path-traversal attempt", async () => {
    const storage = new LocalFileStorage(tempDir());
    for (const key of ["../../etc/passwd", "not-a-uuid.txt", "", "no-extension"]) {
      expect(() => storage.locate(key), key).to.throw("Invalid storage key.");
    }
  });

  it("never overwrites a file already stored at the same key", async () => {
    const storage = new LocalFileStorage(tempDir());
    const fixedId = "11111111-1111-1111-1111-111111111111" as const;
    const original = crypto.randomUUID;
    crypto.randomUUID = () => fixedId;
    try {
      const key = await storage.save(Buffer.from("first"), { contentType: "text/plain", extension: "txt" });
      const error = await rejection(storage.save(Buffer.from("second"), { contentType: "text/plain", extension: "txt" }));
      expect(error.message).to.match(/EEXIST/);
      expect(await storage.read(key)).to.deep.equal(Buffer.from("first"));
    } finally {
      crypto.randomUUID = original;
    }
  });
});

describe("S3FileStorage", () => {
  it("saves, reads and removes arbitrary content via PutObject/GetObject/DeleteObject, never touching real AWS", async () => {
    const fakeS3 = await startFakeS3();
    try {
      const storage = new S3FileStorage(fakeS3.bucket, fakeS3.client, new LocalFileStorage(tempDir()), "uploads/images/");
      const data = Buffer.from("fake png bytes");

      const key = await storage.save(data, { contentType: "image/png", extension: "png" });

      expect(key.startsWith("uploads/images/")).to.equal(true);
      expect(await storage.read(key)).to.deep.equal(data);

      await storage.remove(key);
      expect(fakeS3.objects.size).to.equal(0);
    } finally {
      await fakeS3.close();
    }
  });

  it("falls back to local storage for a key outside its prefix", async () => {
    const fakeS3 = await startFakeS3();
    const dir = tempDir();
    try {
      const local = new LocalFileStorage(dir);
      const storage = new S3FileStorage(fakeS3.bucket, fakeS3.client, local, "uploads/images/");
      const localKey = await local.save(Buffer.from("legacy"), { contentType: "text/plain", extension: "txt" });

      expect(storage.locate(localKey)).to.deep.equal(local.locate(localKey));
      await storage.remove(localKey);
      await rejection(local.read(localKey));
    } finally {
      await fakeS3.close();
    }
  });

  it("locate() on a key inside its prefix returns a signed-URL getter, not a local path", async () => {
    const fakeS3 = await startFakeS3();
    try {
      const storage = new S3FileStorage(fakeS3.bucket, fakeS3.client, new LocalFileStorage(tempDir()), "uploads/images/");
      const key = await storage.save(Buffer.from("x"), { contentType: "image/png", extension: "png" });

      const located = storage.locate(key);
      expect(located).to.have.property("signedUrl").that.is.a("function");
      const url = await (located as { signedUrl: (head: boolean) => Promise<string> }).signedUrl(false);
      expect(new URL(url).pathname).to.equal(`/${fakeS3.bucket}/${key}`);
    } finally {
      await fakeS3.close();
    }
  });
});

describe("supportsPresignedUpload", () => {
  it("is false for LocalFileStorage and for a plain S3FileStorage", async () => {
    const fakeS3 = await startFakeS3();
    try {
      const local = new LocalFileStorage(tempDir());
      const s3 = new S3FileStorage(fakeS3.bucket, fakeS3.client, local, "uploads/images/");
      expect(supportsPresignedUpload(local)).to.equal(false);
      expect(supportsPresignedUpload(s3)).to.equal(false);
    } finally {
      await fakeS3.close();
    }
  });

  it("is true for S3PresignedUploadStorage, narrowing the type so prepare/readPending/discardPending are callable", async () => {
    const fakeS3 = await startFakeS3();
    try {
      type Ref = { ownerId: string };
      const buildPendingKey = (ref: Ref, id: string) => `uploads/documents/pending/${ref.ownerId}/${id}`;
      const storage = new S3PresignedUploadStorage<Ref>(
        fakeS3.bucket,
        fakeS3.client,
        new LocalFileStorage(tempDir()),
        "uploads/documents/",
        buildPendingKey,
      );

      expect(supportsPresignedUpload<Ref>(storage)).to.equal(true);
      if (!supportsPresignedUpload<Ref>(storage)) throw new Error("expected the capability check to pass");

      const ref: Ref = { ownerId: "owner-1" };
      const plan = await storage.prepare(ref, 1024);
      expect(plan.fields.key).to.equal(`uploads/documents/pending/owner-1/${plan.uploadId}`);

      await fakeS3.client.send(
        new PutObjectCommand({ Bucket: fakeS3.bucket, Key: plan.fields.key, Body: Buffer.from("staged document") }),
      );
      expect(await storage.readPending(ref, plan.uploadId, 1024)).to.deep.equal(Buffer.from("staged document"));

      await storage.discardPending(ref, plan.uploadId);
      const error = await rejection(storage.readPending(ref, plan.uploadId, 1024));
      expect(error).to.be.instanceOf(PendingUploadNotFoundError);
    } finally {
      await fakeS3.close();
    }
  });
});
