import crypto from "crypto";
import fs from "fs/promises";
import path from "path";

/**
 * Where recordings live. Keys are generated here, never taken from a client, and are the only
 * thing stored in the database. Swap `LocalAudioStorage` for an object-store implementation
 * (S3, GCS, …) in production; nothing else changes.
 */
export interface AudioStorage {
  /** Stores [data] and returns its key. */
  save(data: Buffer, extension: "wav" | "m4a"): Promise<string>;

  /** The absolute file path for [key], for streaming. */
  locate(key: string): string;

  remove(key: string): Promise<void>;
}

const keyPattern = /^[0-9a-f-]{36}\.(wav|m4a)$/;

export class LocalAudioStorage implements AudioStorage {
  private readonly root: string;

  constructor(dir: string) {
    this.root = path.resolve(dir);
  }

  async save(data: Buffer, extension: "wav" | "m4a") {
    await fs.mkdir(this.root, { recursive: true });
    const key = `${crypto.randomUUID()}.${extension}`;
    // "wx": never overwrite an existing recording.
    await fs.writeFile(path.join(this.root, key), data, { flag: "wx" });
    return key;
  }

  locate(key: string) {
    if (!keyPattern.test(key)) throw new Error("Invalid audio key.");
    return path.join(this.root, key);
  }

  async remove(key: string) {
    await fs.rm(this.locate(key), { force: true });
  }
}
