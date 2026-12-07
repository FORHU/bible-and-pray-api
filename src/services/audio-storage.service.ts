import crypto from "crypto";
import fs from "fs/promises";
import path from "path";

/**
 * Where uploaded files live. Keys are generated here, never taken from a client, and are the only
 * storage references stored in the database.
 *
 * Content-agnostic by design: a caller decides whether a file is a valid audio recording, image
 * or document before calling save() with its already-validated bytes. This layer only moves them.
 */
export type FileMeta = { contentType: string; extension: string };

export interface FileStorage {
  /** Stores [data] and returns its key. */
  save(data: Buffer, meta: FileMeta): Promise<string>;

  /** Reads back the bytes stored at [key]. */
  read(key: string): Promise<Buffer>;

  locate(key: string): { path: string } | { signedUrl: (head: boolean) => Promise<string> };

  remove(key: string): Promise<void>;
}

/**
 * The shape of a key this layer generates: a UUID, a dot, and a short lowercase extension. Guards
 * against path traversal and against an unrelated string being mistaken for a key. It says
 * nothing about which extensions a feature considers valid - that is decided before save() is
 * called - which is why this accepts any short extension rather than only "wav" or "m4a".
 */
export const storageFilename = /^[0-9a-f-]{36}\.[a-z0-9]{1,8}$/;

export class LocalFileStorage implements FileStorage {
  private readonly root: string;

  constructor(dir: string) {
    this.root = path.resolve(dir);
  }

  async save(data: Buffer, meta: FileMeta) {
    await fs.mkdir(this.root, { recursive: true });
    const key = `${crypto.randomUUID()}.${meta.extension}`;
    // "wx": never overwrite an existing file.
    await fs.writeFile(path.join(this.root, key), data, { flag: "wx" });
    return key;
  }

  locate(key: string) {
    if (!storageFilename.test(key)) throw new Error("Invalid storage key.");
    return { path: path.join(this.root, key) };
  }

  async read(key: string) {
    return fs.readFile(this.locate(key).path);
  }

  async remove(key: string) {
    await fs.rm(this.locate(key).path, { force: true });
  }
}
