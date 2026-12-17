import { execFile } from "child_process";
import crypto from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { inspectAudio } from "./audio.util";

/** Makes the compressed offline copy of a recording. Returns M4A (AAC) bytes. */
export type Transcoder = (audio: Buffer, inputExtension: string) => Promise<Buffer>;

/** Offline copies: AAC at 32 kbps, mono. About 40 KB for ten seconds of speech. */
export const OFFLINE_AUDIO = { bitrate: "32k", mimeType: "audio/mp4", extension: "m4a" } as const;

export const sha256 = (data: Buffer) => crypto.createHash("sha256").update(data).digest("hex");

/**
 * Transcodes with the ffmpeg binary (`apk add ffmpeg` in the Docker image; FFMPEG_PATH to use
 * another). Works through a private temporary folder because an MP4 written to a pipe would need
 * fragmenting, which some players handle badly. The output is checked to be real M4A audio.
 */
export function ffmpegTranscoder({ bin = process.env.FFMPEG_PATH || "ffmpeg", timeoutMs = 20_000 } = {}): Transcoder {
  return async (audio, inputExtension) => {
    if (!/^[a-z0-9]{1,8}$/.test(inputExtension)) throw new Error("Invalid input extension.");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "offline-voice-"));
    const input = path.join(dir, `in.${inputExtension}`);
    const output = path.join(dir, `out.${OFFLINE_AUDIO.extension}`);
    try {
      await fs.writeFile(input, audio);
      // prettier-ignore
      const args = [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-i", input,
        "-vn", "-map_metadata", "-1",
        "-ac", "1", "-c:a", "aac", "-b:a", OFFLINE_AUDIO.bitrate,
        "-movflags", "+faststart",
        output,
      ];
      await new Promise<void>((resolve, reject) => {
        execFile(bin, args, { timeout: timeoutMs }, (error, _stdout, stderr) => {
          if (error) reject(new Error(`ffmpeg failed: ${stderr?.toString().trim() || error.message}`));
          else resolve();
        });
      });
      const result = await fs.readFile(output);
      if (inspectAudio(result).format !== "m4a") throw new Error("ffmpeg did not produce M4A audio.");
      return result;
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  };
}
