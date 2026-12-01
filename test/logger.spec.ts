import { expect } from "chai";
import { describe, it } from "mocha";
import { persistLogRecord, serializeLogMessage } from "../src/utils/logger";

describe("serializeLogMessage", () => {
  it("uses a safe fallback for circular log messages", () => {
    const circular: { self?: unknown } = {};
    circular.self = circular;

    expect(serializeLogMessage(circular)).to.equal("[unserializable log message]");
  });

  it("reports and swallows failed database writes", async () => {
    const failure = new Error("database unavailable");
    let reported: unknown;

    await persistLogRecord(
      async () => {
        throw failure;
      },
      (error) => {
        reported = error;
      },
    );

    expect(reported).to.equal(failure);
  });
});
