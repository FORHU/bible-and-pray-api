import { expect } from "chai";
import { describe, it } from "mocha";
import { shutdownServer } from "../src/utils/shutdown";

describe("shutdownServer", () => {
  it("closes the HTTP server before disconnecting Prisma", async () => {
    const calls: string[] = [];
    const server = {
      close: (callback: (error?: Error) => void) => {
        calls.push("close");
        callback();
      },
    };

    await shutdownServer(server, async () => {
      calls.push("disconnect");
    });

    expect(calls).to.deep.equal(["close", "disconnect"]);
  });

  it("disconnects Prisma when closing the HTTP server fails", async () => {
    let disconnected = false;
    const server = {
      close: (callback: (error?: Error) => void) => {
        callback(new Error("close failed"));
      },
    };

    try {
      await shutdownServer(server, async () => {
        disconnected = true;
      });
      expect.fail("Expected server close to fail");
    } catch (error) {
      expect(error).to.be.instanceOf(Error);
    }

    expect(disconnected).to.equal(true);
  });
});
