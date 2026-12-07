import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "crypto";
import { FileMeta, FileStorage, LocalFileStorage, storageFilename } from "./audio-storage.service";

const expiresIn = 300;

/**
 * S3-backed FileStorage. Content-agnostic, like the interface it implements: [objectPrefix] is
 * the only thing that separates one feature's objects from another's in the bucket, and it is
 * supplied by the caller rather than assumed here, so this class carries no feature's key shape.
 *
 * A key outside [objectPrefix] falls back to [local] - recordings saved before this bucket, or
 * this prefix, existed.
 */
export class S3FileStorage implements FileStorage {
  constructor(
    protected bucket: string,
    protected client: S3Client,
    protected local: LocalFileStorage,
    protected objectPrefix: string,
  ) {}

  async save(data: Buffer, meta: FileMeta) {
    const key = `${this.objectPrefix}${randomUUID()}.${meta.extension}`;
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: data, ContentType: meta.contentType }));
    return key;
  }

  locate(key: string) {
    if (!key.startsWith(this.objectPrefix)) return this.local.locate(key);
    const object = this.object(key);
    return {
      signedUrl: (head: boolean) =>
        head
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
    if (!result.Body) throw new Error("File missing");
    return Buffer.from(await result.Body.transformToByteArray());
  }

  protected object(key: string) {
    if (!storageFilename.test(key.slice(this.objectPrefix.length))) throw new Error("Invalid storage key.");
    return { Bucket: this.bucket, Key: key };
  }
}

export type PresignedUploadPlan = { method: "s3-post"; uploadId: string; url: string; fields: Record<string, string> };

/** A staged upload the client put directly in S3 was never completed, or is already gone. */
export class PendingUploadNotFoundError extends Error {}

/**
 * Direct-to-S3 uploads: optional, on top of a FileStorage's own bucket and client. Not every
 * storage backend offers this - a plain S3FileStorage does not, LocalFileStorage never does - so
 * a feature checks for it with supportsPresignedUpload() rather than assuming it from a concrete
 * class.
 */
export interface PresignedUploadStorage<TRef> extends FileStorage {
  prepare(ref: TRef, maxBytes: number): Promise<PresignedUploadPlan>;
  readPending(ref: TRef, uploadId: string, maxBytes: number): Promise<Buffer>;
  discardPending(ref: TRef, uploadId: string): Promise<void>;
}

/** A clean typed capability check, in place of an instanceof check against a concrete class. */
export function supportsPresignedUpload<TRef>(storage: FileStorage): storage is PresignedUploadStorage<TRef> {
  const candidate = storage as Partial<PresignedUploadStorage<TRef>>;
  return (
    typeof candidate.prepare === "function" &&
    typeof candidate.readPending === "function" &&
    typeof candidate.discardPending === "function"
  );
}

/**
 * Adds direct-to-S3 presigned uploads to S3FileStorage, for a feature whose client can upload
 * straight to a per-ref "pending" key and then ask the backend to validate and finalize it.
 * [buildPendingKey] is the only feature-specific thing here - everything else is the S3 machinery
 * already shared with S3FileStorage.
 */
export class S3PresignedUploadStorage<TRef> extends S3FileStorage implements PresignedUploadStorage<TRef> {
  constructor(
    bucket: string,
    client: S3Client,
    local: LocalFileStorage,
    objectPrefix: string,
    private buildPendingKey: (ref: TRef, uploadId: string) => string,
  ) {
    super(bucket, client, local, objectPrefix);
  }

  async prepare(ref: TRef, maxBytes: number): Promise<PresignedUploadPlan> {
    const uploadId = randomUUID();
    const post = await createPresignedPost(this.client, {
      Bucket: this.bucket,
      Key: this.buildPendingKey(ref, uploadId),
      Expires: expiresIn,
      Conditions: [["content-length-range", 1, maxBytes]],
    });
    return { method: "s3-post", uploadId, ...post };
  }

  async readPending(ref: TRef, id: string, maxBytes: number) {
    let body;
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: this.buildPendingKey(ref, id), Range: `bytes=0-${maxBytes}` }),
      );
      body = result.Body;
    } catch (error) {
      if (error instanceof NoSuchKey) throw new PendingUploadNotFoundError("Recording upload not found. Please upload again.");
      throw error;
    }
    if (!body) throw new PendingUploadNotFoundError("The upload is empty.");
    return Buffer.from(await body.transformToByteArray());
  }

  async discardPending(ref: TRef, id: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.buildPendingKey(ref, id) }));
  }
}
