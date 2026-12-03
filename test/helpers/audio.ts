/** A PCM WAV file: [ms] of silence at [rate] Hz, mono, 16-bit. */
export function wav(ms: number, { rate = 16000, declaredSize }: { rate?: number; declaredSize?: number } = {}) {
  const dataBytes = Math.round((rate * 2 * ms) / 1000);
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(declaredSize ?? dataBytes, 40);
  return buf;
}

function box(type: string, ...children: Buffer[]) {
  const body = Buffer.concat(children);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, "ascii");
  return Buffer.concat([head, body]);
}

function mvhd(timescale: number, duration: number) {
  const body = Buffer.alloc(100);
  body.writeUInt32BE(timescale, 12); // version 0: flags(4) creation(4) modification(4) timescale duration
  body.writeUInt32BE(duration, 16);
  return box("mvhd", body);
}

function hdlr(handler: string) {
  const body = Buffer.alloc(24);
  body.write(handler, 8, "ascii"); // version+flags(4) pre_defined(4) handler_type(4)
  return box("hdlr", body);
}

/** A minimal MP4 container: ftyp, then moov with mvhd and one track per [handlers]. */
export function mp4(ms: number, handlers: string[] = ["soun"]) {
  const ftyp = box("ftyp", Buffer.from("M4A \0\0\0\0isomM4A ", "ascii"));
  const traks = handlers.map(h => box("trak", box("mdia", hdlr(h))));
  return Buffer.concat([ftyp, box("moov", mvhd(1000, ms), ...traks), box("mdat", Buffer.alloc(64))]);
}
