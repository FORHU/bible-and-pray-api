import crypto from "crypto";
import fs from "fs/promises";
import path from "path";

/**
 * Where recordings live. Keys are generated here, never taken from a client, and are the only
 * storage references stored in the database.
 */
export interface AudioStorage {
  /** Stores [data] and returns its key. */
  save(data: Buffer, extension: "wav" | "m4a"): Promise<string>;

  locate(key: string): { path: string } | { signedUrl: (head: boolean) => Promise<string> };

  remove(key: string): Promise<void>;
}

export const audioFilename = /^[0-9a-f-]{36}\.(wav|m4a)$/;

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
    if (!audioFilename.test(key)) throw new Error("Invalid audio key.");
    return { path: path.join(this.root, key) };
  }

  async read(key: string) {
    return fs.readFile(this.locate(key).path);
  }

  async remove(key: string) {
    await fs.rm(this.locate(key).path, { force: true });
  }
}
