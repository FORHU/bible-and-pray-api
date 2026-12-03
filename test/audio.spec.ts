import { expect } from "chai";
import { describe, it } from "mocha";
import { InvalidAudioError, inspectAudio } from "../src/utils/audio.util";
import { mp4, wav } from "./helpers/audio";

describe("inspectAudio", () => {
  it("reads a PCM WAV recording's length from its header", () => {
    expect(inspectAudio(wav(2500))).to.deep.equal({ format: "wav", mimeType: "audio/wav", durationMs: 2500 });
  });

  it("measures the data actually present when a streaming recorder left the size unset", () => {
    expect(inspectAudio(wav(1200, { declaredSize: 0xffffffff })).durationMs).to.equal(1200);
    expect(inspectAudio(wav(1200, { declaredSize: 0 })).durationMs).to.equal(1200);
  });

  it("reads an M4A (MP4 audio) recording's length from its movie header", () => {
    expect(inspectAudio(mp4(4500))).to.deep.equal({ format: "m4a", mimeType: "audio/mp4", durationMs: 4500 });
  });

  it("refuses an MP4 that carries video", () => {
    expect(() => inspectAudio(mp4(4500, ["soun", "vide"]))).to.throw(InvalidAudioError);
  });

  it("refuses an MP4 with no audio track", () => {
    expect(() => inspectAudio(mp4(4500, []))).to.throw(InvalidAudioError);
  });

  it("refuses bytes that are not a supported recording", () => {
    expect(() => inspectAudio(Buffer.from("<html>not audio</html>"))).to.throw(InvalidAudioError);
    expect(() => inspectAudio(Buffer.alloc(0))).to.throw(InvalidAudioError);
  });

  it("refuses a WAV whose header is cut short", () => {
    expect(() => inspectAudio(wav(1000).subarray(0, 30))).to.throw(InvalidAudioError);
  });
});
