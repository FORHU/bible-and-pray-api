/**
 * Identifies an uploaded recording and measures its length from the file itself, so limits never
 * rest on what the client claims. Supports PCM WAV and MP4 audio (M4A/AAC), the formats the app
 * records.
 */

export type AudioInfo = { format: "wav" | "m4a"; mimeType: string; durationMs: number };

export class InvalidAudioError extends Error {
  constructor(message = "The recording is not a valid WAV or M4A audio file.") {
    super(message);
  }
}

export function inspectAudio(buf: Buffer): AudioInfo {
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") {
    return { format: "wav", mimeType: "audio/wav", durationMs: wavDuration(buf) };
  }
  if (buf.length >= 8 && buf.toString("ascii", 4, 8) === "ftyp") {
    return { format: "m4a", mimeType: "audio/mp4", durationMs: mp4Duration(buf) };
  }
  throw new InvalidAudioError();
}

function wavDuration(buf: Buffer) {
  let byteRate = 0;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      if (body + 16 > buf.length) break;
      const format = buf.readUInt16LE(body);
      const channels = buf.readUInt16LE(body + 2);
      const sampleRate = buf.readUInt32LE(body + 4);
      byteRate = buf.readUInt32LE(body + 8);
      const blockAlign = buf.readUInt16LE(body + 12);
      const bits = buf.readUInt16LE(body + 14);
      const pcm = format === 1 || format === 3 || format === 0xfffe;
      if (!pcm || channels < 1 || channels > 2 || sampleRate < 8000 || sampleRate > 96000 || ![8, 16, 24, 32].includes(bits)) {
        throw new InvalidAudioError("Unsupported WAV format.");
      }
      if (blockAlign !== channels * (bits / 8) || byteRate !== sampleRate * blockAlign) {
        throw new InvalidAudioError("Inconsistent WAV header.");
      }
    } else if (id === "data") {
      if (!byteRate) break;
      // Streaming writers may leave the size at 0 or 0xFFFFFFFF; count what is really there.
      const present = buf.length - body;
      const bytes = size === 0 || size > present ? present : size;
      return Math.round((bytes / byteRate) * 1000);
    }
    offset = body + size + (size % 2);
  }
  throw new InvalidAudioError("The WAV file has no audio data.");
}

type Box = { type: string; start: number; end: number };

/** The boxes directly inside [start, end). */
function boxes(buf: Buffer, start: number, end: number): Box[] {
  const out: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      size = Number(buf.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) throw new InvalidAudioError("Corrupt MP4 structure.");
    out.push({ type, start: offset + header, end: offset + size });
    offset += size;
  }
  return out;
}

function mp4Duration(buf: Buffer) {
  const moov = boxes(buf, 0, buf.length).find(b => b.type === "moov");
  if (!moov) throw new InvalidAudioError("The MP4 file has no movie header.");
  const children = boxes(buf, moov.start, moov.end);

  const handlers = children
    .filter(b => b.type === "trak")
    .flatMap(trak => boxes(buf, trak.start, trak.end).filter(b => b.type === "mdia"))
    .flatMap(mdia => boxes(buf, mdia.start, mdia.end).filter(b => b.type === "hdlr"))
    .map(h => (h.start + 12 <= h.end ? buf.toString("ascii", h.start + 8, h.start + 12) : ""));
  if (!handlers.includes("soun")) throw new InvalidAudioError("The MP4 file has no audio track.");
  if (handlers.includes("vide")) throw new InvalidAudioError("Video is not accepted, only audio.");

  const mvhd = children.find(b => b.type === "mvhd");
  if (!mvhd) throw new InvalidAudioError("The MP4 file has no movie header.");
  const version = buf.readUInt8(mvhd.start);
  const [timescale, duration] =
    version === 1
      ? [buf.readUInt32BE(mvhd.start + 20), Number(buf.readBigUInt64BE(mvhd.start + 24))]
      : [buf.readUInt32BE(mvhd.start + 12), buf.readUInt32BE(mvhd.start + 16)];
  if (!timescale) throw new InvalidAudioError("The MP4 file has no time scale.");
  return Math.round((duration / timescale) * 1000);
}
