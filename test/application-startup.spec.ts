import { expect } from "chai";
import { describe, it } from "mocha";
import { startApplication } from "../src/utils/application-startup";
import { EnvironmentError } from "../src/utils/environment";

describe("startApplication", () => {
  it("validates the environment, connects and completes setup before starting the HTTP server", async () => {
    const calls: string[] = [];
    const server = { name: "http-server" };

    const result = await startApplication({
      validateEnvironment: () => {
        calls.push("validate");
        return { errors: [], warnings: [] };
      },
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
      reportWarning: () => {
        calls.push("warn");
      },
      reportFailure: () => {
        calls.push("report");
      },
      exit: () => {
        calls.push("exit");
      },
    });

    expect(result).to.equal(server);
    expect(calls).to.deep.equal(["validate", "connect", "setup", "listen"]);
  });

  it("does not start HTTP when database initialization fails and exits non-zero", async () => {
    const calls: string[] = [];
    const failure = new Error("database unavailable");

    const result = await startApplication({
      validateEnvironment: () => ({ errors: [], warnings: [] }),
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
      reportWarning: () => {
        calls.push("warn");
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
      validateEnvironment: () => ({ errors: [], warnings: [] }),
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
      reportWarning: () => {
        calls.push("warn");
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

  // The point of the check: a process that cannot sign a token must not reach the database or bind
  // a port. Before this, a missing ACCESS_TOKEN_SECRET started a server that answered every
  // authenticated request with 401 "Authorization token expired".
  it("refuses to start, and never reaches the database, when the environment is unusable", async () => {
    const calls: string[] = [];
    const problems = ["ACCESS_TOKEN_SECRET is not set.", "DATABASE_URL is not set."];
    let reported: unknown;

    const result = await startApplication({
      validateEnvironment: () => {
        calls.push("validate");
        return { errors: problems, warnings: [] };
      },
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
        return {};
      },
      reportWarning: () => {
        calls.push("warn");
      },
      reportFailure: (error) => {
        reported = error;
        calls.push("report");
      },
      exit: (code) => {
        calls.push(`exit:${code}`);
      },
    });

    expect(result).to.equal(undefined);
    expect(calls).to.deep.equal(["validate", "report", "exit:1"]);
    // Every problem is reported at once, so one restart reveals all of them.
    expect(reported).to.be.instanceOf(EnvironmentError);
    expect((reported as EnvironmentError).problems).to.deep.equal(problems);
    for (const problem of problems) expect((reported as EnvironmentError).message).to.contain(problem);
  });

  it("reports warnings but still starts, so a missing SECRET_KEY is not a blocker", async () => {
    const calls: string[] = [];
    const warned: string[] = [];
    const server = { name: "http-server" };

    const result = await startApplication({
      validateEnvironment: () => {
        calls.push("validate");
        return { errors: [], warnings: ["SECRET_KEY is not set."] };
      },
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
      reportWarning: (message) => {
        warned.push(message);
        calls.push("warn");
      },
      reportFailure: () => {
        calls.push("report");
      },
      exit: (code) => {
        calls.push(`exit:${code}`);
      },
    });

    expect(result).to.equal(server);
    // Warned before the start, not after, so the message is visible even if a later step hangs.
    expect(calls).to.deep.equal(["validate", "warn", "connect", "setup", "listen"]);
    expect(warned).to.deep.equal(["SECRET_KEY is not set."]);
  });
});
