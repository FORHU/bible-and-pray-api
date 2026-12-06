import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "crypto";
import { VoiceOverErrors } from "../models/voice-over.model";
import { audioFilename, AudioStorage, LocalAudioStorage } from "./audio-storage.service";

const prefix = "verse-recordings/";
const expiresIn = 300;

export type VerseUpload = { userId: string; version: string; book: string; chapter: number; verse: number };

function pendingKey(ref: VerseUpload, id: string) {
  return `${prefix}pending/${ref.userId}/${ref.version}/${ref.book}/${ref.chapter}/${ref.verse}/${id}`;
}

export class S3AudioStorage implements AudioStorage {
  constructor(private bucket: string, private client: S3Client, private local: LocalAudioStorage, private objectPrefix = prefix) {}

  async prepare(ref: VerseUpload, maxBytes: number) {
    const uploadId = randomUUID();
    const post = await createPresignedPost(this.client, {
      Bucket: this.bucket, Key: pendingKey(ref, uploadId), Expires: expiresIn,
      Conditions: [["content-length-range", 1, maxBytes]],
    });
    return { method: "s3-post", uploadId, ...post };
  }

  async readPending(ref: VerseUpload, id: string, maxBytes: number) {
    try {
      const { Body } = await this.client.send(new GetObjectCommand({
        Bucket: this.bucket, Key: pendingKey(ref, id), Range: `bytes=0-${maxBytes}`,
      }));
      if (!Body) throw VoiceOverErrors.invalidAudio("The upload is empty.");
      return Buffer.from(await Body.transformToByteArray());
    } catch (error) {
      if (error instanceof NoSuchKey) throw VoiceOverErrors.invalidAudio("Recording upload not found. Please upload again.");
      throw error;
    }
  }

  async discardPending(ref: VerseUpload, id: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: pendingKey(ref, id) }));
  }

  async save(data: Buffer, extension: "wav" | "m4a") {
    const key = `${this.objectPrefix}${randomUUID()}.${extension}`;
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket, Key: key, Body: data, ContentType: extension === "wav" ? "audio/wav" : "audio/mp4",
    }));
    return key;
  }

  locate(key: string) {
    if (!key.startsWith(this.objectPrefix)) return this.local.locate(key);
    const object = this.object(key);
    return {
      signedUrl: (head: boolean) => head
        ? getSignedUrl(this.client, new HeadObjectCommand(object), { expiresIn })
        : getSignedUrl(this.client, new GetObjectCommand(object), { expiresIn }),
    };
  }

  async remove(key: string) {
    if (!key.startsWith(this.objectPrefix)) return this.local.remove(key);
    await this.client.send(new DeleteObjectCommand(this.object(key)));
  }

  async read(key: string) {
    const result = await this.client.send(new GetObjectCommand(this.object(key)));
    if (!result.Body) throw new Error("Recording missing");
    return Buffer.from(await result.Body.transformToByteArray());
  }

  private object(key: string) {
    if (!audioFilename.test(key.slice(this.objectPrefix.length))) throw new Error("Invalid audio key.");
    return { Bucket: this.bucket, Key: key };
  }
}
