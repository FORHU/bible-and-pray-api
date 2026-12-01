import { expect } from "chai";
import { describe, it } from "mocha";
import { startApplication } from "../src/utils/application-startup";

describe("startApplication", () => {
  it("connects and completes setup before starting the HTTP server", async () => {
    const calls: string[] = [];
    const server = { name: "http-server" };

    const result = await startApplication({
      connectToDatabase: async () => {
        calls.push("connect");
      },
      disconnectFromDatabase: async () => {
        calls.push("disconnect");
      },
      setup: async () => {
        calls.push("setup");
      },
      startHttpServer: () => {
        calls.push("listen");
        return server;
      },
      reportFailure: () => {
        calls.push("report");
      },
      exit: () => {
        calls.push("exit");
      },
    });

    expect(result).to.equal(server);
    expect(calls).to.deep.equal(["connect", "setup", "listen"]);
  });

  it("does not start HTTP when database initialization fails and exits non-zero", async () => {
    const calls: string[] = [];
    const failure = new Error("database unavailable");

    const result = await startApplication({
      connectToDatabase: async () => {
        calls.push("connect");
        throw failure;
      },
      disconnectFromDatabase: async () => {
        calls.push("disconnect");
      },
      setup: async () => {
        calls.push("setup");
      },
      startHttpServer: () => {
        calls.push("listen");
        return {};
      },
      reportFailure: (error) => {
        calls.push(error === failure ? "report" : "unexpected-report");
      },
      exit: (code) => {
        calls.push(`exit:${code}`);
      },
    });

    expect(result).to.equal(undefined);
    expect(calls).to.deep.equal(["connect", "report", "disconnect", "exit:1"]);
  });

  it("disconnects Prisma if setup fails before HTTP startup", async () => {
    const calls: string[] = [];

    await startApplication({
      connectToDatabase: async () => {
        calls.push("connect");
      },
      disconnectFromDatabase: async () => {
        calls.push("disconnect");
      },
      setup: async () => {
        calls.push("setup");
        throw new Error("setup failed");
      },
      startHttpServer: () => {
        calls.push("listen");
        return {};
      },
      reportFailure: () => {
        calls.push("report");
      },
      exit: (code) => {
        calls.push(`exit:${code}`);
      },
    });

    expect(calls).to.deep.equal(["connect", "setup", "report", "disconnect", "exit:1"]);
  });
});
